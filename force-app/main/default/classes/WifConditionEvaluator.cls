public with sharing class WifConditionEvaluator {
    private static final Integer CPU_MS = 250;
    private static final Integer HEAP_BYTES = 500000;
    @TestVisible
    private static Boolean withinBudget(Integer cpu, Integer heap) {
        return cpu <= CPU_MS && heap <= HEAP_BYTES;
    }

    // Only evaluate the administrator's expression after signature verification.
    public static Boolean allows(String expression, Map<String, Object> claims) {
        if (expression == null) return true;
        if (String.isBlank(expression) || expression.length() > 1024) return false;
        try {
            Integer beginCpu = Limits.getCpuTime(), beginHeap = Limits.getHeapSize();
            FjsLimitsQuota budget = new FjsLimitsQuota(new Map<String, Object>{
                FjsLimitsQuota.MAX_CPU_MS => CPU_MS,
                FjsLimitsQuota.MAX_HEAP_BYTES => HEAP_BYTES,
                FjsLimitsQuota.MAX_STEPS => 1024
            });
            FjsRuntime rt = new FjsRuntime(null, budget, new List<FjsPlugin>());
            FjsSignature io = new FjsSignature()
                .param('claims', FjsType.OBJECT_MAP)
                .returns(FjsType.BOOLEAN_VALUE);
            Object result = rt.evaluate(expression, new Map<String, Object>{'claims' => claims}, io);
            // Also account for setup and the interval after the last VM quota check.
            return result instanceof Boolean && (Boolean)result &&
                withinBudget(Limits.getCpuTime()-beginCpu, Limits.getHeapSize()-beginHeap);
        } catch (Exception e) {
            // Exception messages can contain claims.
            return false;
        }
    }
}

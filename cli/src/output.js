// Keep sf's error fields without serializing parser state, provider output or causes.
export function errorJson(commandName, message, status, name = 'Error') {
  return {
    name, message, exitCode: status, context: commandName, warnings: [],
    code: String(status), status, commandName,
  }
}

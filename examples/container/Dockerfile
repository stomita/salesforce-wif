FROM node:24-bookworm-slim
ENV SF_DISABLE_LOG_FILE=true SF_DISABLE_TELEMETRY=true SF_DISABLE_AUTOUPDATE=true \
    SF_USE_GENERIC_UNIX_KEYCHAIN=true SF_SKIP_NEW_VERSION_CHECK=true
RUN npm install --global @salesforce/cli@2.155.7 --no-audit --no-fund
WORKDIR /opt/wif
COPY node/package.json node/*.mjs ./node/
COPY cli/package*.json cli/.npmrc ./cli/
RUN npm ci --prefix cli --omit=dev --ignore-scripts --no-audit --no-fund
COPY cli/src ./cli/src
COPY examples/container/run.sh ./run.sh
RUN chmod 755 run.sh && chmod -R a+rX node cli
USER node
RUN sf plugins link /opt/wif/cli --no-install && sf org login wif --help >/dev/null
ENTRYPOINT ["/opt/wif/run.sh"]

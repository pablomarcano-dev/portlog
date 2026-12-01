FROM nginx:1.31.9-alpine

# Patch the inherited XML runtime without suppressing vulnerability findings.
RUN apk add --no-cache 'libxml2>=2.13.9-r5'
RUN apk add --upgrade --no-cache 'libcrypto3>=3.5.9-r2' 'libssl3>=3.5.9-r2'

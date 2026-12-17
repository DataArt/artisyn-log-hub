FROM node:26.15.0-slim
ARG CC_VERSION=latest
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install -g @anthropic-ai/claude-code@${CC_VERSION}
RUN useradd -m tester
COPY collector.js fault-proxy.js experiment.sh /opt/poc/
RUN chmod +x /opt/poc/experiment.sh
USER tester
WORKDIR /home/tester
ENTRYPOINT ["/opt/poc/experiment.sh"]

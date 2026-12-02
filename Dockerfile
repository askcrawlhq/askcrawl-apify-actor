# Apify's Node.js base image, as in the official Actor templates.
FROM apify/actor-node:24-slim

# Install the dependencies first, so source changes don't reinstall them.
COPY --chown=myuser:myuser package*.json ./
RUN npm --quiet set progress=false \
    && npm install --omit=dev --omit=optional \
    && echo "Installed NPM packages:" \
    && (npm list --omit=dev --all || true) \
    && echo "Node.js version:" \
    && node --version \
    && echo "NPM version:" \
    && npm --version

COPY --chown=myuser:myuser . ./

CMD ["node", "src/main.js"]

FROM node:22-alpine

WORKDIR /app

# Application files
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public

# Only include sanitized template snapshot in image; runtime data is mounted via volume
RUN mkdir -p /app/data
COPY data/snapshot.example.json ./data/snapshot.example.json

# Ensure non-root node user owns /app/data with owner-only permissions
RUN chown -R node:node /app/data && chmod 700 /app/data

USER node

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]

FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3000

WORKDIR /app

# Instala só as dependências de produção (aproveita cache de camadas)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Código da aplicação
COPY server.js response.json ./
COPY public ./public

# Roda como usuário não-root
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/" >/dev/null || exit 1

CMD ["node", "server.js"]

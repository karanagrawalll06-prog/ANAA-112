FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY public ./public
COPY data ./data
COPY rules ./rules
ENV PORT=3000 NODE_ENV=production
EXPOSE 3000
CMD ["node", "server/server.js"]

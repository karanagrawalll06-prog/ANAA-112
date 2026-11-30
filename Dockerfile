FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY server ./server
COPY public ./public
COPY data ./data
COPY rules ./rules
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server/server.js"]

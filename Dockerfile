FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY server.js ./
COPY docs ./docs
ENV DATA_DIR=/data
EXPOSE 3000
CMD ["node", "server.js"]

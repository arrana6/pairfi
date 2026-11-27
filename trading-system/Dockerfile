FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
ENV PAIRFI_TS_HTTP_HOST=0.0.0.0
ENV PAIRFI_TS_HTTP_PORT=4780
ENV PAIRFI_TS_EXECUTION_MODE=paper
ENV PAIRFI_TS_LIVE_AUTONOMOUS=false
EXPOSE 4780
CMD ["npm", "start"]

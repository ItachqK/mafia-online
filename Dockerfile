FROM node:22-slim
WORKDIR /app
COPY . .
RUN npm ci && npm run build:web
ENV PORT=3000
EXPOSE 3000
CMD ["npm", "run", "start"]

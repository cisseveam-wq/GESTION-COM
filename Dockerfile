FROM node:22-slim

WORKDIR /app

# Install dependencies (includes tsx and build tools for Vite + Express)
COPY package.json bun.lock* package-lock.json* ./
RUN npm install

# Copy application source
COPY . .

# Build Vite frontend bundle into dist/
RUN npm run build

ENV NODE_ENV=production
ENV PORT=8080

EXPOSE 8080

CMD ["npm", "run", "start"]

FROM node:24-slim
WORKDIR /srv
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build
USER node
EXPOSE 3000
CMD ["npx", "next", "start", "-p", "3000"]

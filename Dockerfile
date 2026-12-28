FROM node:24-alpine
WORKDIR /srv
# The certificates that prove we talk to a real AWS database.
ADD --chmod=444 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /srv/aws-databases.pem
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY shop shop
USER node
CMD ["node", "shop/server.ts"]

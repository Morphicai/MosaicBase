# 演示应用镜像:Node 22 运行时 + 单文件零依赖服务。
FROM node:22-alpine
WORKDIR /app
COPY server.mjs .
EXPOSE 3100
CMD ["node", "server.mjs"]

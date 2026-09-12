import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { join } from "node:path";
import { ValidationPipe, Logger } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { ConfigService } from "@nestjs/config";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { cors: true, rawBody: true });
  app.useStaticAssets(join(__dirname, "..", "public"));
  const swagger = new DocumentBuilder().setTitle("Order Service").setVersion("0.0.1").addBearerAuth().build();
  SwaggerModule.setup("docs", app, SwaggerModule.createDocument(app, swagger));
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  app.use(cookieParser());
  const port = app.get(ConfigService).get<string>("APP_PORT") || 8091;
  await app.listen(port);
  Logger.log(`订单服务启动成功: http://localhost:${port}`, "order-service");
}

bootstrap().catch((error) => {
  console.error("订单服务启动失败:", error);
  process.exit(1);
});

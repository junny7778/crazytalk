import { ClassInClassesController } from "./integrations/classes.controller";
import "reflect-metadata";
import "dotenv/config";
import { ClassInWebhookController } from "./integrations/webhook.controller";
import { ClassInAccountController } from "./integrations/classin.controller";
import { FeishuController } from "./integrations/feishu.controller";
import { processFeishuOutbox } from "./integrations/feishu-dispatcher";
import {
  type ArgumentsHost,
  Catch,
  Controller,
  type ExceptionFilter,
  Get,
  HttpException,
  Module,
  ServiceUnavailableException,
} from "@nestjs/common";
import { NestExpressApplication } from "@nestjs/platform-express";
import { NestFactory } from "@nestjs/core";
import { CommandAccessError } from "../../../packages/shared/src/access";
import { processClassInJob } from "./integrations/worker";
import { settleCompletedLessons } from "./settlement";
import { database, ensureStaffRoles } from "./store";
import { FilesController } from "./integrations/files.controller";
import { IntakeController } from "./integrations/intake.controller";
import { BusinessController } from "./controllers";
import { gzipCompressionMiddleware } from "./compression";
import { z } from "zod";

const configuration = z
  .object({
    DATABASE_URL: z.string().url(),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3011),
  })
  .safeParse(process.env);

if (!configuration.success) {
  throw new Error(
    "Invalid API configuration: " +
      configuration.error.issues
        .map((issue) => issue.path.join("."))
        .join(", "),
  );
}

const { API_PORT } = configuration.data;

@Controller("health")
class HealthController {
  @Get()
  async check() {
    try {
      await database.account.count();
      return { service: "crazytalk-api", database: "ready" };
    } catch {
      throw new ServiceUnavailableException("Database schema is not ready");
    }
  }
}

let settlementTimer: NodeJS.Timeout;
let workerTimer: NodeJS.Timeout;
let cleanupTimer: NodeJS.Timeout;
let feishuTimer: NodeJS.Timeout;
let settlementWork: Promise<void> | undefined;
let workerWork: Promise<void> | undefined;
let feishuWork: Promise<void> | undefined;

@Module({
  controllers: [
    HealthController,
    BusinessController,
    IntakeController,
    FilesController,
    ClassInAccountController,
    ClassInClassesController,
    ClassInWebhookController,
    FeishuController,
  ],
})
class AppModule {
  async onApplicationShutdown() {
    clearInterval(settlementTimer);
    clearInterval(workerTimer);
    clearInterval(cleanupTimer);
    clearInterval(feishuTimer);
    await Promise.allSettled([settlementWork, workerWork, feishuWork]);
    await database.$disconnect();
  }
}

const SESSION_EXPIRED_MESSAGES = new Set([
  "账号已停用或权限已变化",
  "老师登录账号尚未关联档案",
]);

@Catch(CommandAccessError)
class CommandAccessExceptionFilter implements ExceptionFilter {
  catch(exception: CommandAccessError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    const status = SESSION_EXPIRED_MESSAGES.has(exception.message) ? 401 : 403;
    res.status(status).json({
      statusCode: status,
      message: exception.message,
      error: status === 401 ? "Unauthorized" : "Forbidden",
    });
  }
}

async function start() {
  await database.$connect();
  await ensureStaffRoles();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.useGlobalFilters(new CommandAccessExceptionFilter());
  app.use(gzipCompressionMiddleware());
  app.useBodyParser("json", { limit: "15mb" });
  app.setGlobalPrefix("api");
  app.enableShutdownHooks();
  await app.listen(API_PORT, "127.0.0.1");
  settlementTimer = setInterval(() => {
    if (settlementWork) return;
    settlementWork = settleCompletedLessons()
      .then(
        () => {},
        () => {
          process.stderr.write(
            "Automatic settlement failed; records remain pending.\n",
          );
        },
      )
      .finally(() => {
        settlementWork = undefined;
      });
  }, 30000);
  workerTimer = setInterval(() => {
    if (workerWork) return;
    workerWork = processClassInJob()
      .catch(() => {
        process.stderr.write(
          "ClassIn worker failed; records require review.\n",
        );
      })
      .finally(() => {
        workerWork = undefined;
      });
  }, 5000);
  cleanupTimer = setInterval(() => {
    void database.session
      .deleteMany({ where: { expiresAt: { lt: new Date() } } })
      .catch(() => {});
  }, 3600_000);
  feishuTimer = setInterval(() => {
    if (feishuWork) return;
    feishuWork = processFeishuOutbox()
      .then(() => {})
      .catch(() => {
        process.stderr.write("Feishu notification retry failed.\n");
      })
      .finally(() => {
        feishuWork = undefined;
      });
  }, 15_000);
  settlementTimer.unref();
  workerTimer.unref();
  cleanupTimer.unref();
  feishuTimer.unref();
}

start().catch(() => {
  process.stderr.write(
    "API startup failed. Check database availability and configuration.\n",
  );
  process.exitCode = 1;
});

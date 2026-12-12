import "dotenv/config";
import { loadFeishuConfiguration } from "./feishu-config";
import { FeishuClient } from "./feishu-client";

async function main() {
  const config = await loadFeishuConfiguration();
  if (!config) {
    console.error(
      "未检测到可用的飞书应用凭证，请先在 apps/api/.env（或环境变量）中配置 FEISHU_APP_ID 和 FEISHU_APP_SECRET。",
    );
    process.exitCode = 1;
    return;
  }

  const client = new FeishuClient(config);
  const chats = await client.listBotChats();
  if (!chats.length) {
    console.log("机器人当前尚未加入任何群聊。请先在飞书客户端将机器人拉入目标群。");
    return;
  }

  console.log(`共查到 ${chats.length} 个机器人所在群聊：`);
  for (const chat of chats) {
    console.log(`- ${chat.name}  =>  ${chat.chatId}`);
  }
}

void main().catch((error) => {
  console.error("查询飞书群列表失败:", error);
  process.exitCode = 1;
});

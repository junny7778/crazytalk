import Credential, { Config } from "@alicloud/credentials";
import OSS from "ali-oss";

const credentials = new Credential(new Config({
  type: "ecs_ram_role",
  enableIMDSv2: true,
  disableIMDSv1: true,
}));

export function newAttachmentBucket() {
  const { OSS_BUCKET, OSS_REGION } = process.env;
  if (Boolean(OSS_BUCKET) !== Boolean(OSS_REGION)) {
    throw new Error("Set both OSS_BUCKET and OSS_REGION to enable OSS attachment storage");
  }
  return OSS_BUCKET;
}

const clientCache = new Map<
  string,
  { accessKeyId: string; securityToken: string; client: OSS }
>();
const publicClientCache = new Map<
  string,
  { accessKeyId: string; securityToken: string; client: OSS }
>();

export async function attachmentOss(bucket: string) {
  const region = process.env.OSS_REGION;
  if (!region) throw new Error("Set OSS_REGION to read OSS attachments");
  const { accessKeyId, accessKeySecret, securityToken } = await credentials.getCredential();
  if (!accessKeyId || !accessKeySecret || !securityToken) {
    throw new Error("The ECS instance role did not provide temporary OSS credentials");
  }
  const cached = clientCache.get(bucket);
  if (
    cached &&
    cached.accessKeyId === accessKeyId &&
    cached.securityToken === securityToken
  ) {
    return cached.client;
  }
  const client = new OSS({
    bucket,
    region: "oss-" + region,
    internal: true,
    secure: true,
    authorizationV4: true,
    accessKeyId,
    accessKeySecret,
    stsToken: securityToken,
  });
  clientCache.set(bucket, { accessKeyId, securityToken, client });
  return client;
}

export async function attachmentPublicOss(bucket: string) {
  const region = process.env.OSS_REGION;
  if (!region && !process.env.OSS_PUBLIC_ENDPOINT) {
    throw new Error("Set OSS_REGION or OSS_PUBLIC_ENDPOINT to sign public OSS URLs");
  }
  const { accessKeyId, accessKeySecret, securityToken } = await credentials.getCredential();
  if (!accessKeyId || !accessKeySecret || !securityToken) {
    throw new Error("The ECS instance role did not provide temporary OSS credentials");
  }
  const cached = publicClientCache.get(bucket);
  if (
    cached &&
    cached.accessKeyId === accessKeyId &&
    cached.securityToken === securityToken
  ) {
    return cached.client;
  }
  const client = new OSS({
    bucket,
    ...(process.env.OSS_PUBLIC_ENDPOINT
      ? {
          endpoint: process.env.OSS_PUBLIC_ENDPOINT,
          cname: process.env.OSS_PUBLIC_CNAME === "1",
        }
      : { region: "oss-" + region }),
    internal: false,
    secure: true,
    authorizationV4: true,
    accessKeyId,
    accessKeySecret,
    stsToken: securityToken,
  });
  publicClientCache.set(bucket, { accessKeyId, securityToken, client });
  return client;
}

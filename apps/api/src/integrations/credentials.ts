import { classinConfiguration } from "./classin";

export async function loadClassInConfiguration() {
  return classinConfiguration.parse(process.env);
}

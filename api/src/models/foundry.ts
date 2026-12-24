import { DefaultAzureCredential, getBearerTokenProvider } from "@azure/identity";
import OpenAI from "openai";
import { config } from "../lib/config";

// Every model call goes to the one Microsoft Foundry resource named by FOUNDRY_RESOURCE, whoever made the model.
// No adapter calls a provider's own API.

/** Token scope for Claude and for the OpenAI-style endpoints. */
export const FOUNDRY_SCOPE = "https://ai.azure.com/.default";
/** Token scope for the Microsoft decision models. */
export const COGNITIVE_SCOPE = "https://cognitiveservices.azure.com/.default";

let credential: DefaultAzureCredential | undefined;

/** Managed identity in Azure, or the developer's own Azure sign-in locally. */
export function tokenProvider(scope: string): () => Promise<string> {
  credential ??= new DefaultAzureCredential();
  return getBearerTokenProvider(credential, scope);
}

const clients = new Map<string, OpenAI>();

/** One shared client per Foundry path. The OpenAI SDK supplies the retries, timeouts and error types. */
export function foundryClient(path: string, scope = FOUNDRY_SCOPE): OpenAI {
  let client = clients.get(path);
  if (!client) {
    if (!config.foundryResource) throw new Error("FOUNDRY_RESOURCE is not set");
    const key = config.foundryApiKey;
    client = new OpenAI({
      baseURL: `https://${config.foundryResource}.services.ai.azure.com/${path}`,
      apiKey: key || tokenProvider(scope),
      // Set to null so the SDK doesn't pick up OPENAI_* variables from the machine.
      organization: null,
      project: null,
      ...(key ? { defaultHeaders: { "api-key": key, Authorization: null } } : {}),
    });
    clients.set(path, client);
  }
  return client;
}

/** True when Foundry's content filter blocked the prompt. It says so with an HTTP 400, not with an answer. */
export function blockedByFilter(e: unknown): boolean {
  const { status, code } = (e ?? {}) as { status?: unknown; code?: unknown };
  return status === 400 && code === "content_filter";
}

import { AnthropicFoundry } from "@anthropic-ai/foundry-sdk";
import { DefaultAzureCredential, getBearerTokenProvider } from "@azure/identity";
import { config } from "./config";

let client: AnthropicFoundry | undefined;

/** One shared Foundry client. Uses managed identity unless FOUNDRY_API_KEY is set (local dev). */
export function foundry(): AnthropicFoundry {
  if (client) return client;
  if (!config.foundryResource) throw new Error("FOUNDRY_RESOURCE is not set");
  client = config.foundryApiKey
    ? new AnthropicFoundry({ apiKey: config.foundryApiKey, resource: config.foundryResource })
    : new AnthropicFoundry({
        azureADTokenProvider: getBearerTokenProvider(new DefaultAzureCredential(), "https://ai.azure.com/.default"),
        resource: config.foundryResource,
      });
  return client;
}

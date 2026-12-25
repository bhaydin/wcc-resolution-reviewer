# Deploy

Target: the Data and AI subscription. Run steps 1 to 4 to stand it up. Step 5 makes GitHub deploy every push to `main`.

## 1. Foundry

In Microsoft Foundry, create a project and deploy the models named in the app settings. The deployment name is the part after the colon, or the whole setting for Claude, and it must match:

| Step | Default model setting | Notes |
|---|---|---|
| Gate | `microsoft:Decision-1.1` | Decides only whether the text is a resolution; nothing else runs on a no |
| Intake | `claude-haiku-5-5` | Small and cheap; has to agree with the gate |
| Rubric fit | `claude-opus-5-5` | Works out the problems that decide the verdict |
| Prior positions | `openai:gpt-5.6-terra` | Reads the positions list |
| Research | `claude-sonnet-5-6` | Uses the web search tool |
| Writer | `claude-sonnet-5-6` | Same deployment as research is fine |

Set a low tokens-per-minute limit on each deployment.

**Global or US Data Zone.** Global Standard can process a request in any Azure region. Data Zone Standard (US) keeps processing in the US and costs 10% more. The live site uses US Data Zone deployments, named `<model>-us` so the app adds the 10% to its spend count. The sample parameters file points each step at them. With Global deployments, drop the `-us` lines from your parameters file.

## 2. Infrastructure

The subscription's tag policies expect these tags on the resource group: `Client`, `PrimaryOwner`, `ExpectedDeleteDate`, `CreatedDate` and `ExpectedEndDate`. Values are free text. On resources, `Client`, `PrimaryOwner` and `ExpectedDeleteDate` must not be empty and should match the group's, so the template copies those three from the group. To see the current rules:

```bash
az policy assignment list --disable-scope-strict-match --query "[].{name:displayName, params:parameters}" -o jsonc
```

Create the group with the tags:

```bash
az group create -n rg-wcc-reviewer -l centralus \
  --tags PrimaryOwner=<you@example.com> ExpectedDeleteDate=never Client=WCC CreatedDate=<yyyy-mm-dd> ExpectedEndDate=never
cp infra/main.parameters.sample.json infra/main.parameters.json   # fill in values; do not commit
az deployment group create -g rg-wcc-reviewer -f infra/main.bicep -p @infra/main.parameters.json
```

## 3. Let the Function call Foundry

Give the Function's managed identity the **Cognitive Services User** role on the Foundry resource:

```bash
az role assignment create \
  --assignee <functionPrincipalId output> \
  --role "Cognitive Services User" \
  --scope $(az cognitiveservices account show -g <foundry-rg> -n <foundry-resource> --query id -o tsv)
```

## 4. Publish the code

From a machine with the Azure CLI and Node 24:

```bash
cd api && npm ci && npm run build && npm prune --omit=dev
tar -a -c -f ../api.zip host.json package.json prompts data dist/src node_modules
cd ..
az functionapp deployment source config-zip -g rg-wcc-reviewer -n <functionAppName output> --src api.zip
export SWA_CLI_DEPLOYMENT_TOKEN=$(az staticwebapp secrets list -n <staticWebAppName output> --query properties.apiKey -o tsv)   # secret: don't print it
npx -y @azure/static-web-apps-cli deploy ./web --env production
```

Then check that calling the Function App's own hostname directly is refused. Linking it to the static site should allow only traffic that comes through the site.

### Reading the logs

Each review writes one line starting with `review `, with its status, cost and steps. Name the Application Insights resource this template made, `<namePrefix>-ai-...`. Foundry can add its own to the same group, and that one stays empty. A line can take five minutes to show up.

```bash
az monitor app-insights query -g rg-wcc-reviewer --app <namePrefix>-ai-<suffix> --offset 7d \
  --analytics-query "traces | where message startswith 'review ' | project timestamp, message | order by timestamp desc"
```

Publish the API and the site together. The page and the API both check the terms version, so a new API refuses reviews from an old page until it's refreshed.

### Before the public launch

1. Replace every placeholder. This lists them, and should print nothing: `grep -rn 'class="todo"' web --include=*.html`
2. Set the web address. The pages use `https://wcc-resolutions.haydin.ai` in their link previews, and so do `web/robots.txt` and `web/sitemap.xml`. If the address is different, replace it everywhere in `web/`.
3. Point the address at the site: add a CNAME record from it to the static site's default hostname, then add it under **Custom domains** on the Static Web App. Azure issues the certificate.
4. Read `web/terms.html` and `web/privacy.html` against how the site is actually run: who runs it, where it's hosted, which companies' models it uses, and how long records are kept.

### Changing the terms

Change the version line on `web/terms.html` and `web/privacy.html`, the checkbox value in `web/review.html`, and `TERMS_VERSION` in `api/src/lib/terms.ts`. A test fails if they don't match.

## 5. GitHub Actions (optional)

Create an Entra app registration with a federated credential for this repo's `main` branch, and give it **Website Contributor** on the resource group. Then set:

| Kind | Name | Value |
|---|---|---|
| Secret | `AZURE_CLIENT_ID` | App registration client ID |
| Secret | `AZURE_TENANT_ID` | Tenant ID |
| Secret | `AZURE_SUBSCRIPTION_ID` | Subscription ID |
| Secret | `AZURE_STATIC_WEB_APPS_API_TOKEN` | `az staticwebapp secrets list -n <swa> --query properties.apiKey -o tsv` |
| Variable | `FUNCTION_APP_NAME` | `functionAppName` output |

With these set, each push to `main` deploys.

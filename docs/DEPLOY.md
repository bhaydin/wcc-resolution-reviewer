# Deploy

Target: the Data and AI subscription. Run once to stand up the resources, then GitHub Actions deploys on every push to `main`.

## 1. Foundry

In Microsoft Foundry, create a project and deploy the models named in the app settings (deployment names must match):

| Step | Default deployment name | Notes |
|---|---|---|
| Gate | `claude-haiku-5-5` | Decides only whether the text is a resolution; nothing else runs on a no |
| Intake | `claude-haiku-5-5` | Small and cheap; same deployment as the gate |
| Rubric fit | `claude-opus-5-5` | Strongest reasoning; Hosted on Azure |
| Prior positions | `claude-sonnet-5-6` | Reads the positions list |
| Research | `claude-sonnet-5-6` | Uses the web search tool |
| Writer | `claude-sonnet-5-6` | Same deployment as research is fine |

Set a low tokens-per-minute limit on each deployment.

**Global or US Data Zone.** Global Standard can process a request in any Azure region. Data Zone Standard (US) keeps processing in the US and costs 10% more. Either works with the app.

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

## 4. GitHub Actions

Create an Entra app registration with a federated credential for this repo's `main` branch, and give it **Website Contributor** on the resource group. Then set:

| Kind | Name | Value |
|---|---|---|
| Secret | `AZURE_CLIENT_ID` | App registration client ID |
| Secret | `AZURE_TENANT_ID` | Tenant ID |
| Secret | `AZURE_SUBSCRIPTION_ID` | Subscription ID |
| Secret | `AZURE_STATIC_WEB_APPS_API_TOKEN` | `az staticwebapp secrets list -n <swa> --query properties.apiKey -o tsv` |
| Variable | `FUNCTION_APP_NAME` | `functionAppName` output |

Push to `main` to deploy.

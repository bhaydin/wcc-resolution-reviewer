// Citizen Resolution Reviewer: Static Web App + linked Function App (Flex Consumption)
// + storage for audit records, the review queue and spend/rate counters + App Insights + resource-group budget.
// The Foundry project and model deployments are created separately; pass the resource name in.

targetScope = 'resourceGroup'

@description('Short prefix for resource names, lowercase letters and digits.')
param namePrefix string = 'wccrev'

@description('Region for the Function App, storage and monitoring.')
param location string = resourceGroup().location

// The subscription's policies require Client, PrimaryOwner and ExpectedDeleteDate on every resource, matching
// the resource group's values, so copy them from the group. Create the group with those tags first (docs/DEPLOY.md).
var rgTags = resourceGroup().tags
var tags = {
  Client: rgTags.Client
  PrimaryOwner: rgTags.PrimaryOwner
  ExpectedDeleteDate: rgTags.ExpectedDeleteDate
}

@description('Static Web Apps is only offered in a few regions.')
@allowed(['centralus', 'eastus2', 'westus2', 'westeurope', 'eastasia'])
param swaLocation string = 'centralus'

@description('Name of the existing Microsoft Foundry (AI Services) resource that hosts the model deployments.')
param foundryResourceName string

@description('Deployment names for each pipeline step, as created in the Foundry project.')
param modelGate string = 'microsoft:Decision-1.1'
param modelIntake string = 'claude-haiku-5-5'
param modelFit string = 'openai:gpt-5.6-terra'
param modelResearch string = 'claude-sonnet-5-6'
param modelWriter string = 'claude-sonnet-5-6'
param modelPositions string = 'openai:gpt-5.6-terra'

@description('Spring Hearing year being reviewed for; drives the five-year prior-position window.')
param hearingYear int = 2027

@description('Hard daily cap enforced by the Function, in USD.')
param dailySpendLimitUsd int = 10

@description('Reviews allowed per visitor IP per hour.')
param perIpReviewsPerHour int = 5

@description('Monthly budget for this resource group, in USD. Alerts only; the Function enforces the hard cap.')
param monthlyBudgetUsd int = 150

@description('Email addresses that get budget alerts.')
param budgetAlertEmails array

@description('First day of the current month, used as the budget start date.')
param budgetStartDate string = utcNow('yyyy-MM-01')

@description('Upper bound on Function instances, another brake on runaway cost.')
@minValue(1)
param maxFunctionInstances int = 5

var suffix = uniqueString(resourceGroup().id)
var storageName = take('${namePrefix}st${suffix}', 24)
var deployContainer = 'deployments'

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  tags: tags
  // ZRS: the audit records are the copy we'd hand over for a public-records request, so survive a datacenter loss.
  sku: { name: 'Standard_ZRS' }
  kind: 'StorageV2'
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    supportsHttpsTrafficOnly: true
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    // Audit records: keep every version and recover deletions for a year.
    isVersioningEnabled: true
    deleteRetentionPolicy: { enabled: true, days: 365 }
    containerDeleteRetentionPolicy: { enabled: true, days: 365 }
  }
}

resource auditBlob 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'audit'
}

resource deployBlob 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: deployContainer
}

resource queueService 'Microsoft.Storage/storageAccounts/queueServices@2023-05-01' = {
  parent: storage
  name: 'default'
}

// Reviews wait here for the background worker; Static Web Apps ends any API request at 45 seconds.
resource reviewQueue 'Microsoft.Storage/storageAccounts/queueServices/queues@2023-05-01' = {
  parent: queueService
  name: 'reviews'
}

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${namePrefix}-logs-${suffix}'
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    workspaceCapping: { dailyQuotaGb: 1 }
  }
}

resource insights 'Microsoft.Insights/components@2020-02-02' = {
  name: '${namePrefix}-ai-${suffix}'
  location: location
  tags: tags
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logs.id
  }
}

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: '${namePrefix}-plan-${suffix}'
  location: location
  tags: tags
  kind: 'functionapp'
  sku: { name: 'FC1', tier: 'FlexConsumption' }
  properties: { reserved: true }
}

resource func 'Microsoft.Web/sites@2024-04-01' = {
  name: '${namePrefix}-api-${suffix}'
  location: location
  tags: tags
  kind: 'functionapp,linux'
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    functionAppConfig: {
      deployment: {
        storage: {
          type: 'blobContainer'
          value: '${storage.properties.primaryEndpoints.blob}${deployContainer}'
          authentication: { type: 'SystemAssignedIdentity' }
        }
      }
      scaleAndConcurrency: {
        maximumInstanceCount: maxFunctionInstances
        instanceMemoryMB: 2048
      }
      runtime: { name: 'node', version: '24' }
    }
    siteConfig: {
      minTlsVersion: '1.2'
      appSettings: [
        { name: 'AzureWebJobsStorage__accountName', value: storage.name }
        { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: insights.properties.ConnectionString }
        { name: 'FOUNDRY_RESOURCE', value: foundryResourceName }
        { name: 'MODEL_GATE', value: modelGate }
        { name: 'MODEL_INTAKE', value: modelIntake }
        { name: 'MODEL_FIT', value: modelFit }
        { name: 'MODEL_RESEARCH', value: modelResearch }
        { name: 'MODEL_WRITER', value: modelWriter }
        { name: 'MODEL_POSITIONS', value: modelPositions }
        { name: 'HEARING_YEAR', value: string(hearingYear) }
        { name: 'DAILY_SPEND_LIMIT_USD', value: string(dailySpendLimitUsd) }
        { name: 'PER_IP_REVIEWS_PER_HOUR', value: string(perIpReviewsPerHour) }
        { name: 'KILL_SWITCH', value: 'false' }
        { name: 'TABLES_ACCOUNT_URL', value: storage.properties.primaryEndpoints.table }
        { name: 'AUDIT_BLOB_URL', value: storage.properties.primaryEndpoints.blob }
      ]
    }
  }
}

// Function identity -> storage (host, deployment package, audit records, review queue, spend/rate tables).
var roles = {
  blobDataOwner: 'b7e6dc6d-f1e8-4753-8033-0f276bb0955b'
  tableDataContributor: '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3'
  queueDataContributor: '974c5e8b-45b9-4653-ba55-5f855dd0fb88'
}

resource storageRoles 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for r in items(roles): {
  name: guid(storage.id, func.id, r.value)
  scope: storage
  properties: {
    principalId: func.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', r.value)
  }
}]

resource swa 'Microsoft.Web/staticSites@2024-04-01' = {
  name: '${namePrefix}-web-${suffix}'
  location: swaLocation
  tags: tags
  sku: { name: 'Standard', tier: 'Standard' }
  properties: {
    // Code is deployed by the GitHub Actions workflow, not linked here,
    // so the repo URL and tokens stay out of the template.
    stagingEnvironmentPolicy: 'Enabled'
  }
}

// Bring-your-own Function: SWA proxies /api/* to it.
resource backend 'Microsoft.Web/staticSites/linkedBackends@2024-04-01' = {
  parent: swa
  name: 'api'
  properties: {
    backendResourceId: func.id
    region: location
  }
}

// Budget alerts. Azure budgets do not stop spend; they notify. The Function's
// DAILY_SPEND_LIMIT_USD is the real cap, and KILL_SWITCH is the manual stop.
resource alerts 'Microsoft.Insights/actionGroups@2023-01-01' = {
  name: '${namePrefix}-budget-ag'
  location: 'global'
  tags: tags
  properties: {
    groupShortName: 'wccbudget'
    enabled: true
    emailReceivers: [for (e, i) in budgetAlertEmails: {
      name: 'email${i}'
      emailAddress: e
      useCommonAlertSchema: true
    }]
  }
}

resource budget 'Microsoft.Consumption/budgets@2023-11-01' = {
  name: '${namePrefix}-monthly'
  properties: {
    category: 'Cost'
    amount: monthlyBudgetUsd
    timeGrain: 'Monthly'
    timePeriod: { startDate: budgetStartDate }
    notifications: {
      actual50: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 50
        thresholdType: 'Actual'
        contactEmails: budgetAlertEmails
        contactGroups: [alerts.id]
      }
      actual80: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 80
        thresholdType: 'Actual'
        contactEmails: budgetAlertEmails
        contactGroups: [alerts.id]
      }
      actual100: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 100
        thresholdType: 'Actual'
        contactEmails: budgetAlertEmails
        contactGroups: [alerts.id]
      }
      forecast100: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 100
        thresholdType: 'Forecasted'
        contactEmails: budgetAlertEmails
        contactGroups: [alerts.id]
      }
    }
  }
}

output staticWebAppName string = swa.name
output staticWebAppHostname string = swa.properties.defaultHostname
output functionAppName string = func.name
output functionPrincipalId string = func.identity.principalId

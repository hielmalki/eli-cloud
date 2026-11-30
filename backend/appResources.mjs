import {
  CreateRoleCommand,
  GetRoleCommand,
  IAMClient,
  PutRolePolicyCommand,
  UpdateAssumeRolePolicyCommand,
} from '@aws-sdk/client-iam'
import {
  CreateRepositoryCommand,
  ECRClient,
  PutLifecyclePolicyCommand,
  SetRepositoryPolicyCommand,
} from '@aws-sdk/client-ecr'
import {
  CloudWatchLogsClient,
  CreateLogGroupCommand,
  PutRetentionPolicyCommand,
} from '@aws-sdk/client-cloudwatch-logs'
import { appNames, appRolePath, buildRolePath } from './appNames.mjs'
import { awsClientOptions } from './awsClient.mjs'
import { logger, traceStep } from './logger.mjs'

const log = logger.child('AppResources')

const requestTimeoutMs = 10_000
const keepImages = 3

function trustPolicy(service, config) {
  const statement = {
    Effect: 'Allow',
    Principal: { Service: service },
    Action: 'sts:AssumeRole',
  }

  // CodeBuild unterstützt die Bedingung gegen den verwirrten Stellvertreter ausdrücklich.
  if (service === 'codebuild.amazonaws.com') {
    statement.Condition = { StringEquals: { 'aws:SourceAccount': config.awsAccountId } }
  }

  return JSON.stringify({ Version: '2012-10-17', Statement: [statement] })
}

// Rechte der Ausführungsrolle: Die App darf nur in ihre eigene Log-Gruppe schreiben.
// Alles andere, was sie braucht, würde hier ausdrücklich hinzukommen.
function executionPolicy(names) {
  return JSON.stringify({
    Version: '2012-10-17',
    Statement: [{
      Effect: 'Allow',
      Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
      Resource: `${names.logGroupArn}:*`,
    }],
  })
}

// Rechte der Build-Rolle: nur der eigene Quellpfad, nur das eigene Repository. Der Build läuft
// privilegiert (docker build). Diese Rolle ist deshalb die eigentliche Grenze zwischen den Apps.
function buildPolicy(names, config) {
  const codeBuildLogGroup = `arn:aws:logs:${config.region}:${config.awsAccountId}:log-group:/aws/codebuild/${config.codeBuildProject}`
  const bucketArn = `arn:aws:s3:::${config.releaseSourceBucket}`

  return JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Action: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents'],
        Resource: [codeBuildLogGroup, `${codeBuildLogGroup}:*`],
      },
      {
        Effect: 'Allow',
        Action: ['s3:GetObject', 's3:GetObjectVersion'],
        Resource: `${bucketArn}/${names.sourcePrefix}*`,
      },
      {
        Effect: 'Allow',
        Action: ['s3:GetBucketAcl', 's3:GetBucketLocation'],
        Resource: bucketArn,
      },
      {
        Effect: 'Allow',
        Action: 'ecr:GetAuthorizationToken',
        Resource: '*',
      },
      {
        Effect: 'Allow',
        Action: [
          'ecr:BatchCheckLayerAvailability',
          'ecr:InitiateLayerUpload',
          'ecr:UploadLayerPart',
          'ecr:CompleteLayerUpload',
          'ecr:PutImage',
        ],
        Resource: names.repositoryArn,
      },
    ],
  })
}

// Lambda darf das Image nur für genau diese eine Funktion laden. Der Zusatz aws:sourceArn ist nötig,
// weil die Richtlinie sonst jedem Lambda-Dienstaufruf im Konto den Zugriff gäbe.
function repositoryPolicy(names) {
  return JSON.stringify({
    Version: '2012-10-17',
    Statement: [{
      Sid: 'LambdaPullForThisFunction',
      Effect: 'Allow',
      Principal: { Service: 'lambda.amazonaws.com' },
      Action: ['ecr:BatchGetImage', 'ecr:GetDownloadUrlForLayer'],
      Condition: { StringEquals: { 'aws:sourceArn': names.functionArn } },
    }],
  })
}

// Alte Images fallen nach Anzahl weg. Aktiv und Rücknahme-Ziel sind die zwei neuesten, liegen also
// weit innerhalb der Grenze. Lambda behält veröffentlichte Versionen auch ohne das ECR-Image.
function lifecyclePolicy() {
  return JSON.stringify({
    rules: [{
      rulePriority: 1,
      description: `Keep the newest ${keepImages} images`,
      selection: { tagStatus: 'any', countType: 'imageCountMoreThan', countNumber: keepImages },
      action: { type: 'expire' },
    }],
  })
}

// Ein Aufruf, der "gibt es schon" meldet, gilt als Erfolg. Das macht jeden Schritt wiederholbar.
async function allowExisting(call, ...names) {
  try {
    return await call()
  } catch (error) {
    if (names.includes(error.name)) {
      return null
    }
    throw error
  }
}

export class AppResources {
  constructor(pool, config, clients = {}) {
    this.pool = pool
    this.config = config
    const options = awsClientOptions(config)
    this.iam = clients.iam ?? new IAMClient(options)
    this.ecr = clients.ecr ?? new ECRClient(options)
    this.logs = clients.logs ?? new CloudWatchLogsClient(options)
  }

  send(client, command) {
    return client.send(command, { abortSignal: AbortSignal.timeout(requestTimeoutMs) })
  }

  async read(projectId) {
    const { rows: [row] } = await this.pool.query(
      `SELECT project_id AS "projectId", execution_role_arn AS "executionRoleArn",
              build_role_arn AS "buildRoleArn", repository_uri AS "repositoryUri",
              function_arn AS "functionArn", log_group_name AS "logGroupName"
       FROM public.app_resources WHERE project_id = $1`,
      [projectId],
    )
    return row ?? null
  }

  // Legt alles an, was eine App vor dem ersten Build braucht. Die Funktion gehört nicht dazu:
  // Sie braucht ein fertiges Image und entsteht erst beim Veröffentlichen.
  async ensure(projectId) {
    const names = appNames(projectId, this.config)

    await traceStep(log, 'iam.ensureRole', { projectId, kind: 'app' }, () => this.ensureRole({
      name: names.executionRoleName,
      path: appRolePath,
      service: 'lambda.amazonaws.com',
      boundary: this.config.appBoundaryArn,
      policy: executionPolicy(names),
      projectId,
      kind: 'app',
    }))
    await traceStep(log, 'iam.ensureRole', { projectId, kind: 'build' }, () => this.ensureRole({
      name: names.buildRoleName,
      path: buildRolePath,
      service: 'codebuild.amazonaws.com',
      boundary: this.config.buildBoundaryArn,
      policy: buildPolicy(names, this.config),
      projectId,
      kind: 'build',
    }))
    await traceStep(log, 'ecr.ensureRepository', { projectId }, () => this.ensureRepository(names, projectId))
    await traceStep(log, 'logs.ensureLogGroup', { projectId }, () => this.ensureLogGroup(names))

    const resources = {
      projectId,
      executionRoleArn: names.executionRoleArn,
      buildRoleArn: names.buildRoleArn,
      repositoryUri: names.repositoryUri,
      functionArn: names.functionArn,
      logGroupName: names.logGroupName,
    }
    await this.pool.query(
      `INSERT INTO public.app_resources(
         project_id, execution_role_arn, build_role_arn, repository_uri, function_arn, log_group_name
       )
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (project_id) DO UPDATE SET
         execution_role_arn = EXCLUDED.execution_role_arn,
         build_role_arn = EXCLUDED.build_role_arn,
         repository_uri = EXCLUDED.repository_uri,
         function_arn = EXCLUDED.function_arn,
         log_group_name = EXCLUDED.log_group_name,
         updated_at = now()`,
      [
        projectId,
        resources.executionRoleArn,
        resources.buildRoleArn,
        resources.repositoryUri,
        resources.functionArn,
        resources.logGroupName,
      ],
    )
    log.info('app resources ready', { projectId })
    return resources
  }

  async ensureRole({ name, path, service, boundary, policy, projectId, kind }) {
    const created = await allowExisting(
      () => this.send(this.iam, new CreateRoleCommand({
        RoleName: name,
        Path: path,
        AssumeRolePolicyDocument: trustPolicy(service, this.config),
        PermissionsBoundary: boundary,
        Description: `Managed by small-software-cloud for project ${projectId}`,
        Tags: [
          { Key: 'ssc:project', Value: projectId },
          { Key: 'ssc:kind', Value: kind },
        ],
      })),
      'EntityAlreadyExistsException',
    )

    if (!created) {
      // Die Rolle gibt es schon. Eine Rolle ohne unsere Obergrenze würde stillschweigend mehr
      // dürfen als vorgesehen, deshalb lieber abbrechen als weiterbauen.
      const { Role: existing } = await this.send(this.iam, new GetRoleCommand({ RoleName: name }))
      if (existing.Path !== path || existing.PermissionsBoundary?.PermissionsBoundaryArn !== boundary) {
        throw new Error(`IAM role ${name} exists without the expected path or permissions boundary.`)
      }
      await this.send(this.iam, new UpdateAssumeRolePolicyCommand({
        RoleName: name,
        PolicyDocument: trustPolicy(service, this.config),
      }))
    }

    // PutRolePolicy überschreibt. So bleibt die Richtlinie auch dann aktuell, wenn sich der Code ändert.
    await this.send(this.iam, new PutRolePolicyCommand({
      RoleName: name,
      PolicyName: 'ssc-app',
      PolicyDocument: policy,
    }))
  }

  async ensureRepository(names, projectId) {
    await allowExisting(
      () => this.send(this.ecr, new CreateRepositoryCommand({
        repositoryName: names.repositoryName,
        imageTagMutability: 'IMMUTABLE',
        imageScanningConfiguration: { scanOnPush: true },
        tags: [{ Key: 'ssc:project', Value: projectId }],
      })),
      'RepositoryAlreadyExistsException',
    )
    await this.send(this.ecr, new SetRepositoryPolicyCommand({
      repositoryName: names.repositoryName,
      policyText: repositoryPolicy(names),
    }))
    await this.send(this.ecr, new PutLifecyclePolicyCommand({
      repositoryName: names.repositoryName,
      lifecyclePolicyText: lifecyclePolicy(),
    }))
  }

  async ensureLogGroup(names) {
    await allowExisting(
      () => this.send(this.logs, new CreateLogGroupCommand({ logGroupName: names.logGroupName })),
      'ResourceAlreadyExistsException',
    )
    await this.send(this.logs, new PutRetentionPolicyCommand({
      logGroupName: names.logGroupName,
      retentionInDays: this.config.appLogRetentionDays,
    }))
  }
}

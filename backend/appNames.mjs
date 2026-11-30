// Alle Namen und ARNs, die zu einer App gehören. Sie entstehen ausschließlich aus der Projekt-UUID
// und der Konfiguration, nie aus Eingaben eines Agenten. Dadurch sind sie vorhersehbar: Der
// Worker kann eine Repository-Richtlinie für eine Funktion setzen, die es noch nicht gibt.

export const appRolePath = '/ssc-app/'
export const buildRolePath = '/ssc-build/'

export function appNames(projectId, config) {
  const account = config.awsAccountId
  const region = config.region
  const functionName = `ssc-app-${projectId}`
  const repositoryName = `ssc/app/${projectId}`
  // Lambda kann den Pakettyp einer Funktion nicht ändern. ZIP-Apps haben deshalb eine eigene
  // Funktion, die in dieselbe Log-Gruppe schreibt und dieselbe Rolle nutzt.
  const zipFunctionName = `${functionName}-zip`
  const logGroupName = `/aws/lambda/${functionName}`
  const executionRoleName = `ssc-app-${projectId}`
  const buildRoleName = `ssc-build-${projectId}`

  return {
    functionName,
    functionArn: `arn:aws:lambda:${region}:${account}:function:${functionName}`,
    zipFunctionName,
    zipFunctionArn: `arn:aws:lambda:${region}:${account}:function:${zipFunctionName}`,
    aliasName: 'live',
    repositoryName,
    repositoryArn: `arn:aws:ecr:${region}:${account}:repository/${repositoryName}`,
    repositoryUri: `${account}.dkr.ecr.${region}.amazonaws.com/${repositoryName}`,
    logGroupName,
    logGroupArn: `arn:aws:logs:${region}:${account}:log-group:${logGroupName}`,
    executionRoleName,
    executionRoleArn: `arn:aws:iam::${account}:role${appRolePath}${executionRoleName}`,
    buildRoleName,
    buildRoleArn: `arn:aws:iam::${account}:role${buildRolePath}${buildRoleName}`,
    sourcePrefix: `projects/${projectId}/releases/`,
  }
}

// Name und ARN der Funktion, auf der eine Version dieser Art läuft.
export function functionFor(names, runtime) {
  return runtime === 'zip'
    ? { name: names.zipFunctionName, arn: names.zipFunctionArn }
    : { name: names.functionName, arn: names.functionArn }
}

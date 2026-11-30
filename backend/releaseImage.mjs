// Name der Variable, in der der Build den Digest des gepushten Images meldet. Der Worker liest sie
// aus der CodeBuild-Antwort. So braucht er für den Digest keinen eigenen ECR-Aufruf.
export const imageDigestVariable = 'SSC_IMAGE_DIGEST'

// Railpack erkennt die Art der App selbst (Vite/React, Next.js, Node, Python, Go ...) und erzeugt
// daraus ein Image. Die App muss dafür nichts Besonderes mitbringen. Eine feste Version hält den
// Build reproduzierbar; sie wird bewusst nur hier geändert.
export const railpackVersion = '0.43.1'

// Das Railpack-Frontend nutzt MergeOp von BuildKit. Der eingebaute BuildKit des Docker-Daemons auf
// CodeBuild hat MergeOp abgeschaltet ("only enabled with containerd image store backend"). Deshalb
// startet der Build einen eigenen BuildKit als Container (buildx-Treiber "docker-container"). Die Version
// ist wie die von Railpack fest und wird bewusst nur hier geändert.
export const buildkitVersion = 'v0.35.1'

const baseImage = 'ssc-base'
const railpackBuilder = 'railpack'

// Auf das Railpack-Image kommt nur noch der Lambda Web Adapter. Er übersetzt Lambda-Aufrufe in
// HTTP-Anfragen an den Port der App und wartet beim Start, bis die App unter "/" antwortet.
const lambdaLayer = [
  `FROM ${baseImage}`,
  'COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:1.1.0 /lambda-adapter /opt/extensions/lambda-adapter',
  'ENV PORT=8080 AWS_LWA_PORT=8080 AWS_LWA_READINESS_CHECK_PATH=/',
].join('\n')

export function imageBuildspec(imageUri) {
  const encodedDockerfile = Buffer.from(lambdaLayer).toString('base64')
  const registry = imageUri.split('/')[0]

  return JSON.stringify({
    version: '0.2',
    env: { 'exported-variables': [imageDigestVariable] },
    phases: {
      install: {
        commands: [
          `curl -fsSL https://railpack.com/install.sh | RAILPACK_VERSION=${railpackVersion} sh`,
          // Der Start lädt das BuildKit-Image aus dem Netz. Drei Versuche fangen kurze Ausfälle der
          // Registry ab, ohne dass der ganze Release scheitert.
          `for attempt in 1 2 3; do docker buildx create --name ${railpackBuilder} --driver docker-container --driver-opt image=moby/buildkit:${buildkitVersion} --bootstrap && break; docker buildx rm ${railpackBuilder} >/dev/null 2>&1 || true; [ "$attempt" -lt 3 ] || exit 1; sleep 5; done`,
        ],
      },
      build: {
        commands: [
          // Railpack plant den Build aus dem Quellcode, BuildKit führt den Plan aus (mit dem eigenen
          // Builder, siehe buildkitVersion). Die Schicht mit dem Lambda-Adapter baut dagegen der
          // Standard-Builder: "FROM ssc-base" liest das lokale Image, das ein docker-container-Builder nicht sieht.
          'railpack prepare . --plan-out /tmp/railpack-plan.json --info-out /tmp/railpack-info.json',
          `docker buildx build --builder ${railpackBuilder} --build-arg BUILDKIT_SYNTAX=ghcr.io/railwayapp/railpack-frontend:v${railpackVersion} --file /tmp/railpack-plan.json --platform linux/amd64 --provenance=false --load --tag ${baseImage} .`,
          `printf '%s' '${encodedDockerfile}' | base64 --decode | docker buildx build --builder default --platform linux/amd64 --provenance=false --load --tag '${imageUri}' --file - .`,
          // Startprobe: Die App muss unter "/" antworten. Jede Antwort unter 500 zählt, die App wird
          // so genommen, wie sie ist.
          `docker run --detach --name ssc-readiness --publish 127.0.0.1:18080:8080 --env PORT=8080 --tmpfs /tmp '${imageUri}'`,
          "timeout 60 sh -c 'until code=$(curl -s -o /dev/null -w \"%{http_code}\" http://127.0.0.1:18080/); [ \"$code\" -ge 200 ] && [ \"$code\" -lt 500 ]; do sleep 1; done'",
          `aws ecr get-login-password | docker login --username AWS --password-stdin '${registry}'`,
          `docker push '${imageUri}'`,
          // Der Digest bezeichnet genau dieses Image. Deployt wird später per Digest, nie per Tag.
          `export ${imageDigestVariable}=$(docker inspect --format '{{index .RepoDigests 0}}' '${imageUri}' | cut -d@ -f2)`,
        ],
        finally: ['docker rm --force ssc-readiness >/dev/null 2>&1 || true'],
      },
    },
  })
}

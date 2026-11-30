// Gemeinsame Einstellungen für alle AWS-SDK-Clients der Release-Pipeline.
//
// Der Worker läuft in der VPC ohne IPv4-Ausgang (Seite 02). Die Standard-Endpunkte vieler Dienste
// haben kein IPv6. useDualstackEndpoint wird darum je Client gesetzt, nie global über die Umgebung,
// weil das auch Dienste umstellen würde, die dort nicht erreichbar sind.
export function awsClientOptions(config) {
  return {
    region: config.region,
    useDualstackEndpoint: true,
  }
}

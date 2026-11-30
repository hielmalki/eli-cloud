const key='ssc-auth-return'
// Nur diese Adressen dürfen nach der Anmeldung wieder geöffnet werden: Apps und die Zustimmung für ein KI-Werkzeug.
const allowed=/^\/(?:(?:projects|shared)\/[0-9a-f-]{36}(?:\?|$)|connect\/(?:authorize|approve)\?)/i
export function rememberProject(path:string) {
 if(allowed.test(path)) sessionStorage.setItem(key,path)
}
export function authDestination() {
 const path=sessionStorage.getItem(key)
 return path && allowed.test(path) ? path : '/projects'
}

export function clearProjectReturn() { sessionStorage.removeItem(key) }

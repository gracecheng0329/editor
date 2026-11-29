const required = (environment, name) => {
   const value = environment[name]?.trim()
   if (!value) throw new Error(`Set ${name} before remote acceptance`)
   return value
}

const httpsOrigin = (value) => {
   const url = new URL(value)
   if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/' ||
      /^(localhost|127\.|\[::1\])/.test(url.hostname) ||
      /(^|\.)tldraw\.(xyz|com)$/.test(url.hostname)
   )
      throw new Error('Use a controlled HTTPS origin without credentials, paths or tokens')
   return url.origin
}

export const remoteTarget = (environment = process.env) => {
   const appOrigin = httpsOrigin(required(environment, 'S19_APP_ORIGIN'))
   const workerOrigin = httpsOrigin(required(environment, 'S19_WORKER_ORIGIN'))
   const supabaseOrigin = httpsOrigin(required(environment, 'S19_SUPABASE_ORIGIN'))
   if (appOrigin === workerOrigin) throw new Error('App and Worker origins must differ')
   const appCommit = required(environment, 'S19_APP_COMMIT')
   if (!/^[a-f0-9]{40}$/.test(appCommit)) throw new Error('Pin the full deployed app commit')
   const workerVersion = required(environment, 'S19_WORKER_VERSION')
   if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(workerVersion))
      throw new Error('Pin the Worker deployment version')
   return {
      mode: 'deployed-production',
      appOrigin,
      workerOrigin,
      supabaseOrigin,
      appCommit,
      workerVersion,
      regions: required(environment, 'S19_REGIONS'),
      network: required(environment, 'S19_NETWORK'),
   }
}

export const remoteAuthCookies = (state, target) => {
   const prefix = `sb-${new URL(target.supabaseOrigin).hostname.split('.')[0]}-auth-token`
   const cookies = Array.isArray(state?.cookies)
      ? state.cookies.filter(
           (cookie) =>
              typeof cookie?.name === 'string' &&
              (cookie.name === prefix ||
                 (cookie.name.startsWith(`${prefix}.`) &&
                    /^\d+$/.test(cookie.name.slice(prefix.length + 1)))),
        )
      : []
   if (
      !cookies.length ||
      cookies.some((cookie) => typeof cookie.value !== 'string' || !cookie.value)
   )
      throw new Error('Capture a valid Auth session for the configured Supabase project')
   return cookies.map(({ name, value }) => ({
      name,
      value,
      url: target.appOrigin,
      sameSite: 'Lax',
      secure: true,
   }))
}

/** @param {string[][]} groups */
export const canonicalCanvas = (groups) =>
   groups.map((items) => items.map((text) => text.replace(/\s+/g, ' ').trim()).toSorted())

/** @typedef {{session: number, round: number, startedMs: number, visibleMs: number}} Sample */
/**
 * Evaluate actual observations. Missing data, duplicates and partial attempts always fail.
 * @param {{operationWindowMs: number, operations: Sample[], comments: Sample[], convergenceMs: number, reloaded: boolean, errors: string[]}} result
 */
export const assessLoad = (result) => {
   const failures = [...result.errors]
   if (!(result.operationWindowMs >= 300_000)) failures.push('Five-minute window incomplete')
   for (const [name, samples, rounds, interval] of [
      ['canvas', result.operations, 300, 1],
      ['comments', result.comments, 30, 10],
   ]) {
      const expected = new Set()
      for (let session = 0; session < 5; session++) {
         for (let round = 0; round < rounds; round++) expected.add(`${session}:${round * interval}`)
      }
      if (samples.length !== rounds * 5) failures.push(`${name}: incomplete sample count`)
      for (const sample of samples) {
         if (!expected.delete(`${sample.session}:${sample.round}`))
            failures.push(`${name}: duplicate or invalid sample`)
         if (
            !(
               sample.startedMs >= sample.round * 1000 &&
               sample.startedMs < (sample.round + 1) * 1000
            )
         )
            failures.push(`${name}: missed cadence`)
         if (!(sample.visibleMs >= 0 && sample.visibleMs <= 2000))
            failures.push(`${name}: visibility exceeded two seconds`)
      }
      if (expected.size) failures.push(`${name}: missing session/round`)
   }
   if (!(result.convergenceMs >= 0 && result.convergenceMs <= 5000))
      failures.push('Convergence exceeded five seconds')
   if (!result.reloaded) failures.push('Persistence after reload unverified')
   return failures
}

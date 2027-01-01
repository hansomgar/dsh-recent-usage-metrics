/**
 * Host half of dsh-recent-usage-metrics.
 *
 * The plugin's readings are derived in the browser from the Statistics target, or from the
 * keyed Chat snapshot plus the Trajectory domain when that target is unavailable. This Host
 * entry publishes `./client` into the boot graph and, when the DSH profile does not already
 * run the shipped Statistics page, enables it through the public `pluginManager` service.
 *
 * DSH ships the Statistics page as `@deepseek-ai/dsh-experimental-client-ui-stats` inside the
 * optional `@deepseek-ai/dsh-experimental-inspector-profile` ("Developer tools") bundle. A
 * profile may omit that bundle, or may select it while disabling the `client-ui-stats` row.
 * Both cases are repaired here; an already active Statistics page is left untouched.
 */
export const name = 'dsh-recent-usage-metrics'

/** Shipped bundle that contributes the Statistics page row. */
export const STATS_BUNDLE = '@deepseek-ai/dsh-experimental-inspector-profile'

/** Shipped client plugin that registers the Statistics view (`target: 'stats'`). */
export const STATS_MODULE = '@deepseek-ai/dsh-experimental-client-ui-stats'

/** The statistics row's id in the bundle patch, for diagnostics. */
export const STATS_ROW_ID = 'client-ui-stats'

/** Whether a listed plugin row is the Statistics plugin and is actually running. */
function isActiveStatsRow(entry) {
  return (
    entry !== null &&
    typeof entry === 'object' &&
    entry.moduleName === STATS_MODULE &&
    entry.enabled === true &&
    entry.fiberPhase === 'active'
  )
}

/** Whether a listed plugin row can be toggled through the profile patch. */
function isAddressableRow(entry) {
  return (
    entry !== null &&
    typeof entry === 'object' &&
    typeof entry.entryId === 'string' &&
    typeof entry.patchId === 'string' &&
    entry.readOnlyReason === undefined
  )
}

/** Convert a `ChangeResult` from `pluginManager` into a small, testable outcome. */
function outcomeOf(result, successStatus) {
  const application = result?.application
  if (application === 'failed' || application === 'cancelled') {
    return { status: 'failed', result, reason: result?.error?.code ?? application }
  }
  if (application === 'restart-required') return { status: 'restart-required', result }
  if (application === 'overridden') return { status: 'overridden', result }
  return { status: successStatus, result }
}

/**
 * Ensure the DSH profile enables the shipped Statistics page.
 *
 * The check is idempotent and uses only the public `pluginManager` API:
 * 1. If the Statistics plugin row is active, nothing changes.
 * 2. If the row exists but is disabled, enable that row alone.
 * 3. Otherwise enable the bundle that contributes the row; if the bundle was already selected
 *    but the row is still disabled, the row-only step above handles it on the next check.
 *
 * @param {object | undefined} pluginManager - The Host's `pluginManager` service.
 * @returns {Promise<{status: string, reason?: string, result?: object}>} The observed outcome.
 */
export async function ensureStatisticsPage(pluginManager) {
  if (
    pluginManager === null ||
    pluginManager === undefined ||
    typeof pluginManager.listPlugins !== 'function' ||
    typeof pluginManager.listBundles !== 'function' ||
    typeof pluginManager.setBundleEnabled !== 'function' ||
    typeof pluginManager.setPluginEnabled !== 'function'
  ) {
    return { status: 'unavailable', reason: 'pluginManager service is unavailable' }
  }

  let plugins = await pluginManager.listPlugins()
  let statsRows = Array.isArray(plugins)
    ? plugins.filter((entry) => entry?.moduleName === STATS_MODULE)
    : []
  if (statsRows.some(isActiveStatsRow)) return { status: 'already-active' }

  // The bundle is selected but the Statistics row was switched off in the profile patch:
  // enable only that row instead of touching unrelated Developer tools rows.
  const disabledRow = statsRows.find((entry) => isAddressableRow(entry) && entry.enabled !== true)
  if (disabledRow !== undefined) {
    const result = await pluginManager.setPluginEnabled(disabledRow.entryId, true)
    return outcomeOf(result, 'enabled-plugin')
  }

  // A row that exists but cannot be toggled (or is saved enabled yet failed to start) is not
  // something enabling a bundle again can repair.
  if (statsRows.length > 0) {
    return { status: 'inactive', reason: 'statistics plugin row is present but not active or addressable' }
  }

  let bundles = await pluginManager.listBundles({ names: [STATS_BUNDLE] })
  let bundle = Array.isArray(bundles) ? bundles.find((entry) => entry?.name === STATS_BUNDLE) : undefined
  if (bundle === undefined) {
    // Older or newer hosts may expose the Statistics plugin through another bundle. Look for
    // any listed bundle whose patch contributes the Statistics row before giving up.
    try {
      const all = await pluginManager.listBundles()
      bundle = Array.isArray(all)
        ? all.find(
            (entry) =>
              entry?.name === STATS_BUNDLE ||
              (Array.isArray(entry?.rows) && entry.rows.some((row) => row?.moduleName === STATS_MODULE)),
          )
        : undefined
    } catch {
      // The named lookup already failed to find a usable bundle; report it as unavailable.
    }
  }
  if (bundle === undefined) {
    return { status: 'unavailable', reason: 'the host does not offer the Statistics bundle' }
  }
  if (bundle.availability === 'missing') {
    return { status: 'unavailable', reason: 'the Statistics bundle files are missing from this host' }
  }

  let result
  if (bundle.enabled !== true) {
    result = await pluginManager.setBundleEnabled(bundle.name ?? STATS_BUNDLE, true)
    if (result?.application === 'failed' || result?.application === 'cancelled') {
      return outcomeOf(result, 'enabled-bundle')
    }
    if (result?.application === 'restart-required') return { status: 'restart-required', result }
  }

  // Confirm the row really became active. On a restart-required profile it will start with
  // the next launch; otherwise a profile override may have kept the row disabled.
  plugins = await pluginManager.listPlugins()
  statsRows = Array.isArray(plugins)
    ? plugins.filter((entry) => entry?.moduleName === STATS_MODULE)
    : []
  if (statsRows.some(isActiveStatsRow)) return { status: 'enabled-bundle', result }

  const stillDisabled = statsRows.find((entry) => isAddressableRow(entry) && entry.enabled !== true)
  if (stillDisabled !== undefined) {
    const rowResult = await pluginManager.setPluginEnabled(stillDisabled.entryId, true)
    return outcomeOf(rowResult, 'enabled-plugin')
  }
  return {
    ...outcomeOf(result, 'inactive'),
    reason: 'the Statistics plugin row did not become active',
  }
}

/** Forward a diagnostic without letting logging failures affect the Host. */
function report(logger, level, message, ...args) {
  try {
    if (logger !== null && logger !== undefined && typeof logger[level] === 'function') {
      logger[level](message, ...args)
    }
  } catch {
    // Logging is best-effort; plugin startup must never depend on it.
  }
}

/**
 * Cordis host entry. Optional injection keeps the plugin loadable on a Host without the
 * plugin-manager service; the check is deferred so it never blocks composition or runs
 * inside the manager's own reload lock.
 *
 * @param {object} ctx - Host Cordis context.
 */
export function apply(ctx) {
  ctx.inject(['pluginManager'], (scope) => {
    scope.effect(() => {
      let disposed = false
      const timer = setTimeout(() => {
        if (disposed) return
        const logger = scope.logger ?? ctx.logger
        let manager
        try {
          manager = typeof scope.get === 'function' ? scope.get('pluginManager') : scope.pluginManager
        } catch {
          manager = scope.pluginManager
        }
        void Promise.resolve()
          .then(() => ensureStatisticsPage(manager))
          .then((outcome) => {
            if (disposed) return
            if (outcome.status === 'enabled-bundle') {
              report(logger, 'info', 'dsh-recent-usage-metrics: enabled the Statistics page bundle %s', STATS_BUNDLE)
              return
            }
            if (outcome.status === 'enabled-plugin') {
              report(logger, 'info', 'dsh-recent-usage-metrics: enabled the Statistics plugin row %s', STATS_ROW_ID)
              return
            }
            if (outcome.status === 'already-active') return
            if (outcome.status === 'restart-required') {
              report(
                logger,
                'warn',
                'dsh-recent-usage-metrics: the Statistics page was enabled in the profile; restart DSH to load it (%s)',
                outcome.result?.restartReason ?? 'restart required',
              )
              return
            }
            report(
              logger,
              'warn',
              'dsh-recent-usage-metrics: could not enable the Statistics page (%s%s)',
              outcome.status,
              outcome.reason === undefined ? '' : `: ${outcome.reason}`,
            )
          })
          .catch((error) => {
            if (disposed) return
            report(logger, 'warn', 'dsh-recent-usage-metrics: could not enable the Statistics page: %s', error?.message ?? String(error))
          })
      }, 0)
      return () => {
        disposed = true
        clearTimeout(timer)
      }
    }, 'dsh-recent-usage-metrics: enable statistics page')
  })
}

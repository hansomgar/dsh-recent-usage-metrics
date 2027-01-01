/**
 * Host-half tests for the automatic Statistics-page enablement.
 *
 * DSH ships the Statistics page as @deepseek-ai/dsh-experimental-client-ui-stats inside the
 * optional @deepseek-ai/dsh-experimental-inspector-profile bundle. A profile can omit that
 * bundle, or select it while disabling the client-ui-stats row. The host half must:
 *   - leave an already active Statistics page untouched;
 *   - enable only the disabled row when the bundle is already selected;
 *   - enable the bundle when the row is absent;
 *   - persist the request through pluginManager and report restart/failure without breaking
 *     plugin startup.
 *
 * The fakes mirror only the public pluginManager/listPlugins/listBundles method contracts the
 * host half uses; no DSH installation is required to run this file.
 */
const path = require('node:path')
const { pathToFileURL } = require('node:url')

let failures = 0
let checks = 0
const assert = (label, ok, detail) => {
  checks += 1
  console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (ok || detail === undefined ? '' : `  [${detail}]`))
  if (!ok) failures += 1
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function createManager(options = {}) {
  const state = {
    bundleOffered: options.bundleOffered ?? true,
    bundleEnabled: options.bundleEnabled ?? false,
    rowExists: options.rowExists ?? false,
    rowEnabled: options.rowEnabled ?? false,
    rowActive: options.rowActive ?? options.rowEnabled ?? false,
    rowAddressable: options.rowAddressable ?? true,
    setBundleResult: options.setBundleResult,
    setPluginResult: options.setPluginResult,
  }
  const calls = { listPlugins: 0, listBundles: [], setBundleEnabled: [], setPluginEnabled: [] }
  const row = () => {
    if (!state.rowExists) return []
    return [
      {
        entryId: 'include:client-ui-stats',
        moduleName: '@deepseek-ai/dsh-experimental-client-ui-stats',
        enabled: state.rowEnabled,
        fiberPhase: state.rowEnabled && state.rowActive ? 'active' : null,
        ...(state.rowAddressable
          ? { patchId: 'client-ui-stats' }
          : { readOnlyReason: 'unaddressable' }),
      },
    ]
  }
  return {
    state,
    calls,
    async listPlugins() {
      calls.listPlugins += 1
      if (options.throwOnListPlugins === true) throw new Error('profile read failed')
      return row()
    },
    async listBundles(listOptions) {
      calls.listBundles.push(listOptions)
      if (!state.bundleOffered) return []
      const bundle = {
        name: '@deepseek-ai/dsh-experimental-inspector-profile',
        enabled: state.bundleEnabled,
        availability: 'installation',
        official: true,
        installed: false,
        optional: true,
        removable: false,
        rows: [{ rowId: 'client-ui-stats', moduleName: '@deepseek-ai/dsh-experimental-client-ui-stats' }],
      }
      if (listOptions?.names !== undefined) {
        return listOptions.names.includes(bundle.name) ? [bundle] : []
      }
      return [bundle]
    },
    async setBundleEnabled(name, enabled) {
      calls.setBundleEnabled.push([name, enabled])
      if (state.setBundleResult !== undefined) return state.setBundleResult
      state.bundleEnabled = enabled
      if (enabled) {
        // A normally enabled bundle contributes its enabled-by-default Statistics row.
        state.rowExists = true
        state.rowEnabled = true
        state.rowActive = options.rowDisabledByOverride === true ? false : true
        if (options.rowDisabledByOverride === true) state.rowEnabled = false
      }
      return { changed: true, application: 'applied', stage: 'enable', target: name, enabled }
    },
    async setPluginEnabled(id, enabled) {
      calls.setPluginEnabled.push([id, enabled])
      if (state.setPluginResult !== undefined) return state.setPluginResult
      state.rowEnabled = enabled
      state.rowActive = enabled
      return { changed: true, application: 'applied', stage: 'enable', target: id, enabled }
    },
  }
}

function createLogger() {
  const lines = []
  return {
    lines,
    info: (...args) => lines.push(['info', args]),
    warn: (...args) => lines.push(['warn', args]),
  }
}

;(async () => {
  const lib = await import(pathToFileURL(path.join(__dirname, '..', 'lib', 'index.js')).href)
  const { apply, ensureStatisticsPage, STATS_BUNDLE, STATS_MODULE } = lib

  assert('host entry exports the module name', lib.name === 'dsh-recent-usage-metrics')
  assert('host entry exports apply', typeof apply === 'function')
  assert('statistics bundle constant is the shipped Developer tools bundle', STATS_BUNDLE === '@deepseek-ai/dsh-experimental-inspector-profile')
  assert('statistics module constant is the shipped stats client plugin', STATS_MODULE === '@deepseek-ai/dsh-experimental-client-ui-stats')

  {
    const manager = createManager({ bundleEnabled: true, rowExists: true, rowEnabled: true, rowActive: true })
    const outcome = await ensureStatisticsPage(manager)
    assert('an already active Statistics page is left untouched', outcome.status === 'already-active')
    assert('no bundle or plugin is toggled when the page is active', manager.calls.setBundleEnabled.length === 0 && manager.calls.setPluginEnabled.length === 0 && manager.calls.listBundles.length === 0)
  }

  {
    const manager = createManager({ bundleEnabled: false, rowExists: false })
    const outcome = await ensureStatisticsPage(manager)
    assert('a profile without the bundle enables the Developer tools bundle', outcome.status === 'enabled-bundle')
    assert('the bundle toggle uses the public setBundleEnabled API', JSON.stringify(manager.calls.setBundleEnabled) === JSON.stringify([[STATS_BUNDLE, true]]))
    assert('enabling the bundle does not toggle unrelated rows individually', manager.calls.setPluginEnabled.length === 0)
    assert('after enabling, the Statistics row is active', manager.state.rowActive === true)
  }

  {
    const manager = createManager({ bundleEnabled: true, rowExists: true, rowEnabled: false, rowActive: false })
    const outcome = await ensureStatisticsPage(manager)
    assert('a selected bundle with the Statistics row disabled enables only that row', outcome.status === 'enabled-plugin')
    assert('the row toggle uses setPluginEnabled with the live entry id', JSON.stringify(manager.calls.setPluginEnabled) === JSON.stringify([['include:client-ui-stats', true]]))
    assert('the bundle itself is not re-enabled when only the row was disabled', manager.calls.setBundleEnabled.length === 0)
  }

  {
    const manager = createManager({ bundleEnabled: false, rowExists: false, rowDisabledByOverride: true })
    const outcome = await ensureStatisticsPage(manager)
    assert('a bundle enable followed by a profile row override still repairs the row', outcome.status === 'enabled-plugin')
    assert('the two-step repair enables the bundle first and then the row', manager.calls.setBundleEnabled.length === 1 && manager.calls.setPluginEnabled.length === 1)
  }

  {
    const manager = createManager({ bundleEnabled: false, rowExists: false })
    manager.state.setBundleResult = { changed: true, application: 'restart-required', restartReason: 'no-hmr', stage: 'enable', target: STATS_BUNDLE, enabled: true }
    const outcome = await ensureStatisticsPage(manager)
    assert('a startup-only profile reports restart-required after saving the change', outcome.status === 'restart-required' && outcome.result.restartReason === 'no-hmr')
    assert('restart-required is not reported as a failed activation', outcome.status !== 'failed')
  }

  {
    const manager = createManager({ bundleEnabled: false, rowExists: false })
    manager.state.setBundleResult = { changed: false, application: 'failed', stage: 'enable', target: STATS_BUNDLE, enabled: true, error: { code: 'incompatible-version' } }
    const outcome = await ensureStatisticsPage(manager)
    assert('a refused bundle reports failed with the manager error code', outcome.status === 'failed' && outcome.reason === 'incompatible-version')
  }

  {
    const manager = createManager({ bundleOffered: false })
    const outcome = await ensureStatisticsPage(manager)
    assert('a host without the optional Statistics bundle reports unavailable', outcome.status === 'unavailable')
    assert('an unavailable bundle triggers no toggle attempt', manager.calls.setBundleEnabled.length === 0 && manager.calls.setPluginEnabled.length === 0)
  }

  {
    const outcome = await ensureStatisticsPage(undefined)
    assert('a host without pluginManager is tolerated as unavailable', outcome.status === 'unavailable')
  }

  {
    const manager = createManager({ bundleEnabled: true, rowExists: true, rowEnabled: true, rowActive: false })
    const outcome = await ensureStatisticsPage(manager)
    assert('a saved-but-inactive Statistics row is reported inactive, not re-enabled blindly', outcome.status === 'inactive' && manager.calls.setPluginEnabled.length === 0)
  }

  {
    const manager = createManager({ bundleEnabled: true, rowExists: true, rowEnabled: false, rowActive: false, rowAddressable: false })
    const outcome = await ensureStatisticsPage(manager)
    assert('an unaddressable Statistics row is reported inactive without bypassing the manager', outcome.status === 'inactive' && manager.calls.setPluginEnabled.length === 0)
  }

  {
    const manager = createManager({ bundleEnabled: false, rowExists: false })
    const logger = createLogger()
    const cleanups = []
    const scope = {
      logger,
      pluginManager: manager,
      get: (name) => (name === 'pluginManager' ? manager : undefined),
      effect: (fn) => {
        const cleanup = fn()
        if (typeof cleanup === 'function') cleanups.push(cleanup)
        return cleanup
      },
    }
    let injected = null
    apply({ logger, inject: (services, callback) => { injected = { services, callback }; callback(scope) } })
    assert('host apply injects pluginManager optionally', injected !== null && injected.services.includes('pluginManager'))
    assert('the enablement check is deferred instead of blocking composition', manager.calls.listPlugins === 0)
    await wait(30)
    assert('the deferred check enables the Statistics bundle through pluginManager', JSON.stringify(manager.calls.setBundleEnabled) === JSON.stringify([[STATS_BUNDLE, true]]))
    assert('a successful automatic enablement is logged at info level', logger.lines.some(([level, args]) => level === 'info' && String(args[0]).includes('enabled the Statistics page bundle')))
    assert('apply registers a cleanup disposer', cleanups.length === 1)
    for (const cleanup of cleanups) cleanup()
  }

  {
    const manager = createManager({ bundleEnabled: false, rowExists: false })
    const logger = createLogger()
    let cleanup = null
    const scope = {
      logger,
      pluginManager: manager,
      get: () => manager,
      effect: (fn) => { cleanup = fn() },
    }
    apply({ logger, inject: (_services, callback) => callback(scope) })
    cleanup()
    await wait(30)
    assert('unloading the plugin before the deferred check cancels the toggle', manager.calls.listPlugins === 0 && manager.calls.setBundleEnabled.length === 0)
  }

  {
    const manager = createManager({ throwOnListPlugins: true })
    const logger = createLogger()
    const scope = { logger, pluginManager: manager, get: () => manager, effect: (fn) => fn() }
    apply({ logger, inject: (_services, callback) => callback(scope) })
    await wait(30)
    assert('a pluginManager read failure is caught and logged without breaking startup', logger.lines.some(([level, args]) => level === 'warn' && String(args[0]).includes('could not enable the Statistics page')))
  }

  console.log(`\n${checks} checks, ${failures} failed`)
  process.exit(failures === 0 ? 0 : 1)
})().catch((error) => {
  console.error(error)
  process.exit(1)
})

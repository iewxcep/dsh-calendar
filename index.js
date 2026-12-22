import storeModule from './lib/store.cjs';
import toolsModule from './lib/tools.cjs';
import rpcModule from './lib/rpc.cjs';

const { CalendarStore } = storeModule;
const { registerTools } = toolsModule;
const { registerRpc } = rpcModule;

export const name = 'dsh-calendar';
export const inject = ['tools', 'connection'];

/**
 * Host half of the DSH calendar: local JSON storage with multiple local
 * calendars, RPC for the browser panel and ten model-visible tools. Data stays
 * on this machine.
 */
export async function apply(ctx, config = {}) {
  const options = {};
  if (config && typeof config.dataDir === 'string' && config.dataDir) options.dataDir = config.dataDir;
  const store = new CalendarStore(options);
  await store.init();

  ctx.effect(() => {
    let disposeRpc = null;
    let disposeTools = null;
    try {
      disposeRpc = registerRpc(ctx, store);
      disposeTools = registerTools(ctx, store);
    } catch (error) {
      try { if (typeof disposeRpc === 'function') void disposeRpc(); } catch { /* ignore */ }
      try { if (typeof disposeTools === 'function') disposeTools(); } catch { /* ignore */ }
      throw error;
    }
    return async () => {
      try { if (typeof disposeTools === 'function') disposeTools(); } catch { /* ignore */ }
      try { if (typeof disposeRpc === 'function') await disposeRpc(); } catch { /* ignore */ }
      await store.flush();
    };
  });
}

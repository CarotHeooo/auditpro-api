
    const LS_ACTIVE_CLOUD_USER = 'auditpro_active_cloud_user_v1';

    function collectAppStateItemsForCloud(fallbackTs) {
      const out = [];
      try {
        let workspaces = [{ id: 'default', name: 'Hồ sơ mặc định' }];
        let activeWorkspaceId = 'default';
        try {
          const wsRaw = localStorage.getItem('auditpro_acc_workspaces_v1');
          if (wsRaw) {
            const parsed = JSON.parse(wsRaw);
            if (Array.isArray(parsed) && parsed.length) workspaces = parsed;
          }
          const actRaw = localStorage.getItem('auditpro_acc_active_ws_v1');
          if (actRaw && /^[a-zA-Z0-9_-]{1,48}$/.test(actRaw)) activeWorkspaceId = actRaw;
        } catch (e) {}
        const states = {};
        const stateUpdatedAt = {};
        let newestTs = '';
        let hasAnyState = false;
        const ids = new Set(['default', activeWorkspaceId, ...workspaces.map((w) => w && w.id).filter(Boolean)]);
        ids.forEach((id) => {
          const safeId = /^[a-zA-Z0-9_-]{1,48}$/.test(String(id)) ? String(id) : 'default';
          if (['__proto__','constructor','prototype'].includes(safeId)) return;
          const key = safeId === 'default' ? 'auditpro_accounting_v1' : `auditpro_accounting_v1_ws_${safeId}`;
          const raw = localStorage.getItem(key);
          if (raw) {
            try {
              const parsed = JSON.parse(raw);
              states[safeId] = parsed;
              const ts = String((parsed && (parsed.updatedAt || parsed.lastAutoBackupAt)) || fallbackTs);
              stateUpdatedAt[safeId] = ts;
              if (!newestTs || ts > newestTs) newestTs = ts;
              hasAnyState = true;
            } catch (e) {}
          }
        });
        if (hasAnyState) {
          const itemTs = newestTs || fallbackTs;
          // Đẩy từng workspace tách biệt theo accounting_state_ws_<id> để 2 máy sửa 2 công ty không đè mất nhau
          Object.keys(states).forEach((wsId) => {
            const wsTs = stateUpdatedAt[wsId] || itemTs;
            out.push({
              store: 'app_state',
              id: 'accounting_state_ws_' + wsId,
              data: { id: 'accounting_state_ws_' + wsId, workspaceId: wsId, state: states[wsId], updated_at: wsTs },
              updated_at: wsTs,
              deleted: false
            });
          });
          // Vẫn giữ bản snapshot tổng hợp tương thích ngược cho Telegram / bản cũ
          out.push({
            store: 'app_state',
            id: 'accounting_state_v1',
            data: { id: 'accounting_state_v1', activeWorkspaceId, workspaces, states, stateUpdatedAt, updated_at: itemTs },
            updated_at: itemTs,
            deleted: false
          });
        }
      } catch (e) {}
      try {
        const ssaRaw = localStorage.getItem('auditpro_smart_scan_v1');
        if (ssaRaw) {
          const parsedSsa = JSON.parse(ssaRaw);
          const ssaDocs = parsedSsa && Array.isArray(parsedSsa.records) ? parsedSsa.records : (parsedSsa && Array.isArray(parsedSsa.docs) ? parsedSsa.docs : (Array.isArray(parsedSsa) ? parsedSsa : []));
          const ssaDocMaxTs = ssaDocs.reduce((mx, d) => {
            const t = String((d && (d.updated_at || d.updatedAt || d.created_at || d.createdAt)) || '');
            return t > mx ? t : mx;
          }, '');
          const ssaTs = String((parsedSsa && (parsedSsa.updated_at || parsedSsa.updatedAt || parsedSsa.savedAt)) || ssaDocMaxTs || '1970-01-01T00:00:00.000Z');
          out.push({
            store: 'app_state',
            id: 'smart_scan_queue_v1',
            data: { id: 'smart_scan_queue_v1', queue: parsedSsa, updated_at: ssaTs },
            updated_at: ssaTs,
            deleted: false
          });
        }
      } catch (e) {}
      return out;
    }

    function validCloudWorkspace(id) {
      return typeof id==='string' && /^[a-zA-Z0-9_-]{1,48}$/.test(id) && !['__proto__','constructor','prototype'].includes(id);
    }

    function applyCloudLedger(id, incoming, stamp, forceOverwrite) {
      if(!validCloudWorkspace(id)||!incoming||!['accounts','journalEntries','vouchers'].every(k=>Array.isArray(incoming[k])))
        throw Error('Hồ sơ kế toán Cloud không hợp lệ. Giữ nguyên sổ trên máy.');
      const key=id==='default'?'auditpro_accounting_v1':'auditpro_accounting_v1_ws_'+id;
      const existingRaw=localStorage.getItem(key),next=JSON.stringify(incoming);
      if(existingRaw===next)return {applied:0,skippedOlder:0};
      const local=existingRaw&&!forceOverwrite?JSON.parse(existingRaw):null;
      const localTs=Date.parse(local?.updatedAt||local?.lastAutoBackupAt);
      const remoteTs=Date.parse(incoming.updatedAt||stamp);
      if (!forceOverwrite && existingRaw && localTs && remoteTs && remoteTs < localTs)
        return {applied:0,skippedOlder:1};
      if(existingRaw&&!forceOverwrite){
        if(!localTs||!remoteTs||remoteTs===localTs)return {applied:0,skippedOlder:1};
        // A later clock alone cannot authorize loss of a local posting or a locked period.
        for(const k of ['journalEntries','vouchers','inventoryTxns','arApItems','fixedAssets','payrollRows','lockedPeriods']){
          const idKey=k==='lockedPeriods'?'period':'id';
          const rows=new Map((incoming[k]||[]).map(x=>[x[idKey],x]));
          if((local[k]||[]).some(x=>!rows.has(x[idKey])||
            (['journalEntries','vouchers','lockedPeriods'].includes(k)&&JSON.stringify(rows.get(x[idKey]))!==JSON.stringify(x))))
            throw Error('Xung đột sổ '+id+' ('+k+'). Đã giữ bản trên máy. Sao lưu và đối chiếu trước khi ghi đè.');
        }
      }
      localStorage.setItem(key,next);
      const api=window.AccountingPro;
      if(api?.getActiveWorkspaceId?.()===id){api.loadState();api.render?.();}
      return {applied:1,skippedOlder:0};
    }

    function applyAppStateItemFromCloud(it, forceOverwrite, dedicated=new Set()) {
      if (!it || it.store !== 'app_state' || !it.data || typeof it.data !== 'object') return { applied: 0, skippedOlder: 0 };
      if(String(it.id||'').startsWith('accounting_state_ws_')){
        const id=it.id.slice('accounting_state_ws_'.length);
        if(it.data.workspaceId!==undefined&&it.data.workspaceId!==id)throw Error('Mã công ty Cloud không khớp.');
        return applyCloudLedger(id,it.data.state,it.data.updated_at||it.updated_at,forceOverwrite);
      }
      if (it.id === 'accounting_state_v1') {
        const d = it.data;
        let appliedCount = 0;
        let skippedOlder = 0;
        if (d.states && typeof d.states === 'object') {
          Object.keys(d.states).forEach((wsId) => {
            if(dedicated.has(wsId))return;
            const result=applyCloudLedger(wsId,d.states[wsId],d.stateUpdatedAt?.[wsId]||it.updated_at,forceOverwrite);
            skippedOlder+=result.skippedOlder;
            appliedCount+=result.applied;
          });
        }
        if (Array.isArray(d.workspaces) && d.workspaces.length) {
          let curWs = [];
          try { curWs = JSON.parse(localStorage.getItem('auditpro_acc_workspaces_v1') || '[]') || []; } catch (e) {}
          const mergedMap = new Map();
          curWs.concat(d.workspaces).forEach((w) => { if (w && validCloudWorkspace(w.id)) mergedMap.set(w.id, w); });
          localStorage.setItem('auditpro_acc_workspaces_v1', JSON.stringify(Array.from(mergedMap.values())));
        }
        const curActive = localStorage.getItem('auditpro_acc_active_ws_v1');
        if (!curActive && validCloudWorkspace(d.activeWorkspaceId)) {
          const actId = (typeof d.activeWorkspaceId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(d.activeWorkspaceId)) ? d.activeWorkspaceId : 'default';
          localStorage.setItem('auditpro_acc_active_ws_v1', actId);
          window.AccountingPro?.loadState?.();
        }
        if (appliedCount > 0 && window.AccountingPro) {
          if (typeof window.AccountingPro.loadState === 'function') window.AccountingPro.loadState();
          if (typeof window.AccountingPro.render === 'function') window.AccountingPro.render();
        }
        return { applied: appliedCount, skippedOlder };
      }
      if (it.id === 'smart_scan_queue_v1' && it.data.queue !== undefined) {
        const incomingTs = String(it.data.queue?.updated_at || it.data.updated_at || it.updated_at || '');
        const localTs = String(localStorage.getItem('auditpro_smart_scan_updated_at') || '');
        if (!forceOverwrite && localTs && (!incomingTs || incomingTs < localTs)) {
          return { applied: 0, skippedOlder: 1 };
        }
        const curRaw = localStorage.getItem('auditpro_smart_scan_v1');
        if (curRaw) {
          try { localStorage.setItem('auditpro_smart_scan_backup_prev', curRaw); } catch (_) {}
        }
        let incomingObj = it.data.queue;
        if (typeof incomingObj === 'string') { try { incomingObj = JSON.parse(incomingObj); } catch (_) { incomingObj = null; } }
        if(!Array.isArray(incomingObj?.records)||incomingObj.records.some(r=>!r?.id))
          throw Error('Hàng đợi Smart Scan trên Cloud không hợp lệ.');
        let localObj = null;
        if(curRaw&&!forceOverwrite)localObj=JSON.parse(curRaw);
        let finalVal = '';
        if (incomingObj && Array.isArray(incomingObj.records) && localObj && Array.isArray(localObj.records)) {
          const mapById = new Map();
          localObj.records.forEach((r) => { if (r && r.id) mapById.set(r.id, r); });
          incomingObj.records.forEach((r) => {
            if (!r || !r.id) return;
            const prev = mapById.get(r.id);
            if(prev&&((prev.profileId||'default')!==(r.profileId||'default')||
              (prev.linkedJournalId&&prev.linkedJournalId!==r.linkedJournalId)))throw Error('Xung đột liên kết Smart Scan. Giữ bản trên máy.');
            if (!prev || String(r.updatedAt || '') > String(prev.updatedAt || '')) mapById.set(r.id, r);
          });
          finalVal = JSON.stringify(Object.assign({}, localObj, incomingObj, { records: Array.from(mapById.values()) }));
        } else {
          finalVal = typeof it.data.queue === 'string' ? it.data.queue : JSON.stringify(it.data.queue);
        }
        localStorage.setItem('auditpro_smart_scan_v1', finalVal);
        if (incomingTs) localStorage.setItem('auditpro_smart_scan_updated_at', incomingTs);
        if (window.__reloadSmartScan) window.__reloadSmartScan();
        return { applied: 1, skippedOlder: 0 };
      }
      return { applied: 0, skippedOlder: 0 };
    }

    async function clearLocalDataForAccountSwitch() {
      try {
        if (APP.db && !APP.memMode) {
          await new Promise((resolve, reject) => {
            try {
              const tx = APP.db.transaction(ALL_AUDITPRO_STORES, 'readwrite');
              ALL_AUDITPRO_STORES.forEach((s) => {
                try { tx.objectStore(s).clear(); } catch (e) {}
              });
              tx.oncomplete = () => resolve();
              tx.onerror = () => reject(tx.error || new Error('Không xóa được IndexedDB'));
              tx.onabort = () => reject(tx.error || new Error('Xóa IndexedDB bị hủy'));
            } catch (e) { resolve(); }
          });
        }
      } catch (e) {}
      ALL_AUDITPRO_STORES.forEach((s) => { APP[s] = []; });
      try {
        const toRemove = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!k) continue;
          if (
            k === 'auditpro_accounting_v1' ||
            k === 'auditpro_acc_workspaces_v1' ||
            k === 'auditpro_acc_active_ws_v1' ||
            k.startsWith('auditpro_accounting_v1_ws_') ||
            k === 'auditpro_smart_scan_v1' ||
            k.startsWith('auditpro_accounting_auto_backups_v1') ||
            k.startsWith('auditpro_acc_r2_lastkey_ws_') ||
            k === 'auditpro_cloud_tombstones_v1' ||
            k === 'auditpro_cloud_base_ts_v1' ||
            k === 'auditpro_cloud_base_hashes_v1' ||
            k === 'auditpro_cloud_conflicts_v1' ||
            k === 'auditpro_ai_pool' ||
            k === 'auditpro_ai_keys' ||
            k.startsWith('auditpro_ai_consent_') ||
            k.includes('_pre_restore_backup') ||
            k.includes('_corrupt_') ||
            k === 'auditpro_r2_files_v1' ||
            k === 'auditpro_auto_backups_v1' ||
            k === 'auditpro_last_backup_v1' ||
            k.startsWith('auditpro_smart_scan')
          ) {
            toRemove.push(k);
          }
        }
        toRemove.forEach((k) => localStorage.removeItem(k));
        localStorage.setItem('auditpro_skip_sample_seed_v1', '1');
        // Xóa API key AI cục bộ bên trong prefs để tài khoản mới không dùng sót key tài khoản cũ
        if (APP && APP.prefs) {
          APP.prefs.apiKey = '';
          APP.prefs.geminiKey = '';
          APP.prefs.groqKey = '';
          APP.prefs.kiloKey = '';
          APP.prefs.openrouterKey = '';
          if (typeof savePrefsLocal === 'function') savePrefsLocal();
        }
        // Xóa blob ảnh Smart Scan trong IndexedDB
        if (typeof indexedDB !== 'undefined' && indexedDB.deleteDatabase) {
          try { indexedDB.deleteDatabase('auditpro_smart_scan_blobs_v1'); } catch (e) {}
        }
      } catch (e) {}
      try {
        window.SmartScanAccounting?.resetAccountView?.();
        const cfg = getCloudSyncConfig();
        cfg.lastPullAt = '';
        cfg.lastSyncAt = '';
        persistCloudSyncConfig(cfg);
      } catch (e) {}
      if (window.AccountingPro) {
        try {
          if (typeof window.AccountingPro.loadState === 'function') window.AccountingPro.loadState();
          if (typeof window.AccountingPro.render === 'function') window.AccountingPro.render();
        } catch (e) {}
      }
      if (typeof renderAll === 'function') {
        try { renderAll(); } catch (e) {}
      }
    }

    const LS_CLOUD_TOMBSTONES = 'auditpro_cloud_tombstones_v1';
    const LS_CLOUD_BASE_TS = 'auditpro_cloud_base_ts_v1';

    function getCloudTombstones() {
      try {
        const raw = localStorage.getItem(LS_CLOUD_TOMBSTONES);
        const obj = raw ? JSON.parse(raw) : {};
        return (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
      } catch (e) { return {}; }
    }
    function saveCloudTombstones(map) {
      try { localStorage.setItem(LS_CLOUD_TOMBSTONES, JSON.stringify(map || {})); } catch (e) {}
    }
    function recordCloudTombstone(store, id) {
      if (!store || !id) return;
      const map = getCloudTombstones();
      map[store + ':' + String(id)] = { store, id: String(id), updated_at: new Date().toISOString() };
      saveCloudTombstones(map);
    }
    function getCloudBaseTsMap() {
      try {
        const raw = localStorage.getItem(LS_CLOUD_BASE_TS);
        const obj = raw ? JSON.parse(raw) : {};
        return (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
      } catch (e) { return {}; }
    }
    function saveCloudBaseTsMap(map) {
      try { localStorage.setItem(LS_CLOUD_BASE_TS, JSON.stringify(map || {})); } catch (e) {}
    }

    function guardCloudOwner(){
      const owner=()=>{const u=typeof getCloudSession==='function'?getCloudSession()?.user:null;return u?.id||u?.username||'';};
      const start=owner();
      return ()=>{if(owner()!==start)throw Error('Tài khoản đã đổi. Dừng đồng bộ.');};
    }
    async function cloudSyncPush(fullPush) {
      const guard=guardCloudOwner();
      setCloudSyncStatus('Đang chuẩn bị dữ liệu đẩy lên D1...', 'info');
      try {
        const items = [];
        const fallbackTs = new Date().toISOString();
        const baseTsMap = getCloudBaseTsMap();
        const hashKeyLS = 'auditpro_cloud_base_hashes_v1';
        let baseHashMap = {};
        try { baseHashMap = JSON.parse(localStorage.getItem(hashKeyLS) || '{}') || {}; } catch (e) { baseHashMap = {}; }
        const quickHash = (str) => {
          let h = 2166136261;
          for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
          return (h >>> 0).toString(16) + '_' + str.length;
        };
        const pendingHashes = {};
        const tombstones = getCloudTombstones();
        const pushedKeys = new Set();
        const cfg0 = getCloudSyncConfig();
        const lastSyncAt = String(cfg0.lastSyncAt || '');
        for (const store of ALL_AUDITPRO_STORES) {
          const arr = await dbGetAll(store);
          for (const rec of arr) {
            if (!rec || !rec.id) continue;
            const k = store + ':' + String(rec.id);
            const recTs = String(rec.updated_at || rec.created_at || fallbackTs);
            const baseTs = baseTsMap[k] ? String(baseTsMap[k]) : '';
            // AP-10: So sánh hash nội dung thay vì chỉ dựa đồng hồ thiết bị (tránh sót sửa khi đồng hồ iPhone chạy chậm)
            const curHash = quickHash(JSON.stringify(rec));
            const prevHash = baseHashMap[k] ? String(baseHashMap[k]) : '';
            if (!fullPush && baseTs && lastSyncAt && !rec._deleted) {
              if (prevHash && curHash === prevHash) continue;
              if (!prevHash && recTs <= baseTs) continue;
            }
            pendingHashes[k] = curHash;
            items.push({
              store,
              id: String(rec.id),
              data: rec,
              updated_at: recTs,
              base_updated_at: baseTs || undefined,
              deleted: Boolean(rec._deleted)
            });
            pushedKeys.add(k);
          }
        }
        // Push pending local delete tombstones
        const sentTombKeys = [];
        Object.keys(tombstones).forEach((k) => {
          const tb = tombstones[k];
          if (!tb || !tb.store || !tb.id || pushedKeys.has(k)) return;
          const baseTs = baseTsMap[k] ? String(baseTsMap[k]) : '';
          items.push({
            store: tb.store,
            id: String(tb.id),
            data: { id: String(tb.id), _deleted: true },
            updated_at: String(tb.updated_at || fallbackTs),
            base_updated_at: baseTs || undefined,
            deleted: true
          });
          sentTombKeys.push(k);
        });
        const appStateItems = collectAppStateItemsForCloud(fallbackTs);
        appStateItems.forEach((x) => {
          const k = 'app_state:' + String(x.id);
          const baseTs = baseTsMap[k] ? String(baseTsMap[k]) : '';
          if (baseTs) x.base_updated_at = baseTs;
          items.push(x);
        });
        if (!items.length) {
          setCloudSyncStatus('Không có thay đổi mới nào cần đẩy lên Cloud.', 'ok');
          return { ok: true, upserted: 0, conflicts: [] };
        }
        let total = 0;
        let lastServerTime = fallbackTs;
        const allConflicts = [];
        const conflictKeySet = new Set();
        for (let i = 0; i < items.length; i += CLOUD_SYNC_BATCH_SIZE) {
          const batch = items.slice(i, i + CLOUD_SYNC_BATCH_SIZE);
          guard();
          const res = await cloudApiFetch('/api/sync/push', {
            method: 'POST',
            body: JSON.stringify({ items: batch })
          });
          guard();
          if(!res?.ok||!Array.isArray(res.conflicts)||!res.server_time||!Number.isInteger(res.upserted)||res.upserted+res.conflicts.length!==batch.length)
            throw Error('Cloud chưa xác nhận đủ bản ghi.');
          const batchConflicts=res.conflicts;
          batchConflicts.forEach((c) => {
            allConflicts.push(c);
            conflictKeySet.add(c.store + ':' + String(c.id));
          });
          const srvTime = (res && res.server_time) ? res.server_time : fallbackTs;
          lastServerTime = srvTime;
          batch.forEach((it) => {
            const k = it.store + ':' + String(it.id);
            if (conflictKeySet.has(k)) return;
            baseTsMap[k] = srvTime;
            if (pendingHashes[k]) baseHashMap[k] = pendingHashes[k];
          });
          total+=res.upserted;
          saveCloudBaseTsMap(baseTsMap);
        }
        sentTombKeys.forEach((k) => { if (!conflictKeySet.has(k)) delete tombstones[k]; });
        saveCloudTombstones(tombstones);
        saveCloudBaseTsMap(baseTsMap);
        try { localStorage.setItem(hashKeyLS, JSON.stringify(baseHashMap)); } catch (e) {}
        const cfg = getCloudSyncConfig();
        cfg.lastSyncAt = lastServerTime;
        persistCloudSyncConfig(cfg);
        const cMsg = allConflicts.length ? ` • ⚠️ ${allConflicts.length} bản ghi xung đột (giữ bản trên máy — hãy tải Cloud kiểm tra)` : '';
        setCloudSyncStatus(`Đã lưu trên Cloud: ${total} bản ghi (Cloudflare D1)${cMsg}.`, allConflicts.length ? 'err' : 'ok');
        if (typeof toast === 'function') toast(allConflicts.length ? `Đã đẩy ${total} bản ghi, có ${allConflicts.length} xung đột!` : `Đã đẩy ${total} bản ghi lên Cloud`, allConflicts.length ? 'warn' : 'success');
        return { ok: true, upserted: total, conflicts: allConflicts, server_time: lastServerTime };
      } catch (err) {
        setCloudSyncStatus('Đẩy dữ liệu thất bại: ' + (err && err.message ? err.message : String(err)), 'err');
        if (typeof toast === 'function') toast('Lưu trên Cloud thất bại', 'error');
        return { ok: false, error: err && err.message ? err.message : String(err) };
      }
    }

    async function cloudSyncPull(forceFull, opts) {
      const guard=guardCloudOwner();
      const forceOverwrite = Boolean(opts && opts.forceOverwrite);
      setCloudSyncStatus('Đang kéo thay đổi mới từ Cloud...', 'info');
      try {
        const cfg = getCloudSyncConfig();
        let since = (!forceFull && cfg.lastPullAt) ? cfg.lastPullAt : '1970-01-01T00:00:00.000Z';
        const items = [];
        let res = null;
        for (let page = 0; page < 200; page++) {
          guard();
          res = await cloudApiFetch('/api/sync/pull?since=' + encodeURIComponent(since) + '&limit=500', { method: 'GET' });
          guard();
          if(!Array.isArray(res?.items))throw Error('Phản hồi Cloud không hợp lệ.');
          const batch=res.items;
          items.push(...batch);
          if (!res.has_more || !res.next_since || res.next_since === since || !batch.length || page===199) {
            if(res.has_more)throw Error('Chưa tải đủ các trang Cloud. Giữ mốc đồng bộ cũ.');
            break;
          }
          since = String(res.next_since);
        }
        let applied = 0;
        let deletedApplied = 0;
        let skippedOlder = 0;
        const localCache = {};
        const baseTsMap = getCloudBaseTsMap();
        const tombstones = getCloudTombstones();
        const dedicated=new Set(items.filter(x=>x?.store==='app_state'&&!x.deleted&&String(x.id).startsWith('accounting_state_ws_')).map(x=>x.id.slice('accounting_state_ws_'.length)));
        let appStateApplied = 0;
        for (const it of items) {
          guard();
          if (it && it.store === 'app_state' && !it.deleted) {
            const resState = applyAppStateItemFromCloud(it, forceOverwrite,dedicated);
            const kApp = 'app_state:' + String(it.id);
            if (it.updated_at&&!resState.skippedOlder) baseTsMap[kApp] = String(it.updated_at);
            if (resState && typeof resState === 'object') {
              if (resState.applied > 0) appStateApplied += resState.applied;
              if (resState.skippedOlder > 0) skippedOlder += resState.skippedOlder;
            } else if (resState) {
              appStateApplied++;
            }
            continue;
          }
          if (!it || !ALL_AUDITPRO_STORES.includes(it.store) || !it.id) continue;
          const kRec = it.store + ':' + String(it.id);
          if (!localCache[it.store]) {
            const arr = await dbGetAll(it.store);
          guard();
            localCache[it.store] = new Map(arr.map((r) => [String(r.id), r]));
          }
          const existing = localCache[it.store].get(String(it.id));
          const remoteTs = String(it.updated_at || '');
          const localTs = existing ? String(existing.updated_at || existing.created_at || '') : '';
          if (it.deleted) {
            if (!forceOverwrite && existing && localTs && remoteTs && remoteTs < localTs) {
              skippedOlder++;
              continue;
            }
            if (existing) {
              await dbDelete(it.store, String(it.id), true);
              localCache[it.store].delete(String(it.id));
              deletedApplied++;
            }
            delete tombstones[kRec];
            if (remoteTs) baseTsMap[kRec] = remoteTs;
            continue;
          }
          if (!forceOverwrite && existing && localTs && remoteTs && remoteTs < localTs) {
            skippedOlder++;
            try {
              const cKey = 'auditpro_cloud_conflicts_v1';
              const cMap = JSON.parse(localStorage.getItem(cKey) || '{}') || {};
              cMap[kRec] = { store: it.store, id: String(it.id), localTs, remoteTs, remoteData: it.data, detectedAt: new Date().toISOString() };
              localStorage.setItem(cKey, JSON.stringify(cMap));
            } catch (e) {}
            continue;
          }
          const rec = (it.data && typeof it.data === 'object') ? Object.assign({}, it.data, { id: String(it.id) }) : null;
          if (rec) {
            await dbPut(it.store, rec, true);
            localCache[it.store].set(String(it.id), rec);
            delete tombstones[kRec];
            if (remoteTs) baseTsMap[kRec] = remoteTs;
            applied++;
          }
        }
        guard();
        saveCloudBaseTsMap(baseTsMap);
        saveCloudTombstones(tombstones);
        if (applied > 0 || deletedApplied > 0) await refreshAppFromIndexedDB();
        applied += appStateApplied;
        const newCfg = getCloudSyncConfig();
        if (skippedOlder === 0) {
          newCfg.lastPullAt = (res && (res.next_since || res.server_time)) ? (res.next_since || res.server_time) : new Date().toISOString();
          newCfg.lastSyncAt = newCfg.lastPullAt;
        }
        persistCloudSyncConfig(newCfg);
        setCloudSyncStatus(`Đã tải trên Cloud: áp dụng ${applied} bản ghi mới${skippedOlder ? `, bỏ qua ${skippedOlder} bản cũ hơn` : ''}.`, 'ok');
        if (typeof toast === 'function') toast(`Đã kéo ${applied} bản ghi từ Cloud`, 'success');
        return { ok: true, applied, skippedOlder, count: items.length };
      } catch (err) {
        setCloudSyncStatus('Kéo dữ liệu thất bại: ' + (err && err.message ? err.message : String(err)), 'err');
        if (typeof toast === 'function') toast('Tải trên Cloud thất bại', 'error');
        return { ok: false, error: err && err.message ? err.message : String(err) };
      }
    }

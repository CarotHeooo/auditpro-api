  // ==================== CANVAS RENDERING & 4-CORNER DRAG ====================
  function drawActiveCanvas() {
    const canvas = document.getElementById('ssaMainCanvas');
    const rec = store && store.records.find((r) => r.id === activeRecordId);
    if (!canvas || !rec || !rec.pages.length) return;
    const page = rec.pages[rec.activePageIdx] || rec.pages[0];
    const mode = canvas.dataset.mode || 'processed'; // original | processed | crop
    const img = new Image();
    const token=String(Number(canvas.dataset.request||0)+1);
    canvas.dataset.request=token;
    img.onload = function () {
      if(canvas.dataset.request!==token||rec.id!==activeRecordId)return;
      const maxW = 540;
      const sc = Math.min(1, maxW / img.width);
      canvas.width = Math.round(img.width * sc);
      canvas.height = Math.round(img.height * sc);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      // Highlight selected OCR field bounding box if available
      if (mode==='processed' && selectedFieldKey && rec.fields?.[selectedFieldKey]?.bbox?.pageIndex===rec.activePageIdx) {
        const b = rec.fields[selectedFieldKey].bbox;
        const rx = (b.x0 / img.width) * canvas.width;
        const ry = (b.y0 / img.height) * canvas.height;
        const rw = ((b.x1 - b.x0) / img.width) * canvas.width;
        const rh = ((b.y1 - b.y0) / img.height) * canvas.height;
        ctx.strokeStyle = '#1E4E6E';
        ctx.lineWidth = 3;
        ctx.fillStyle = 'rgba(30, 78, 110, 0.18)';
        ctx.fillRect(rx, ry, Math.max(20, rw), Math.max(14, rh));
        ctx.strokeRect(rx, ry, Math.max(20, rw), Math.max(14, rh));
      }

      // Draw draggable 4 corners in crop mode
      if (mode === 'crop' && Array.isArray(page.corners)) {
        const pts = page.corners.map((c) => ({ x: c.x * canvas.width, y: c.y * canvas.height }));
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.closePath();
        ctx.strokeStyle = '#2C6E91';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fillStyle = 'rgba(44, 110, 145, 0.14)';
        ctx.fill();
        pts.forEach((p, idx) => {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
          ctx.fillStyle = '#153952';
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(idx + 1), p.x, p.y);
        });
      }
    };
    img.src = (mode === 'original' || mode === 'crop') ? page.originalDataUrl : page.processedDataUrl;
  }

  function bindCanvasDrag() {
    const canvas = document.getElementById('ssaMainCanvas');
    if (!canvas || canvas.dataset.bound === '1') return;
    canvas.dataset.bound = '1';

    function getPos(ev) {
      const r = canvas.getBoundingClientRect();
      const pt = ev.touches && ev.touches[0] ? ev.touches[0] : ev;
      return {
        x: Math.max(0, Math.min(1, (pt.clientX - r.left) / r.width)),
        y: Math.max(0, Math.min(1, (pt.clientY - r.top) / r.height))
      };
    }

    function onStart(ev) {
      if (canvas.dataset.mode !== 'crop') return;
      const rec = store.records.find((r) => r.id === activeRecordId);
      const page = rec && rec.pages[rec.activePageIdx];
      if (!page) return;
      const pos = getPos(ev);
      let best = -1, bestD = 0.09;
      page.corners.forEach((c, i) => {
        const d = Math.hypot(c.x - pos.x, c.y - pos.y);
        if (d < bestD) { bestD = d; best = i; }
      });
      draggingCorner = best;
      if (best >= 0) ev.preventDefault();
    }

    function onMove(ev) {
      if (draggingCorner < 0 || canvas.dataset.mode !== 'crop') return;
      const rec = store.records.find((r) => r.id === activeRecordId);
      const page = rec && rec.pages[rec.activePageIdx];
      if (!page) return;
      const pos = getPos(ev);
      page.corners[draggingCorner] = pos;
      drawActiveCanvas();
      ev.preventDefault();
    }

    function onEnd() {
      if (draggingCorner >= 0) {
        draggingCorner = -1;
        saveStore();
      }
    }

    canvas.addEventListener('pointerdown', onStart);
    canvas.addEventListener('pointermove', onMove);
    if (!globalPointerUpBound) {
      global.addEventListener('pointerup', onEnd);
      globalPointerUpBound = true;
    }
  }

  async function reprocessActivePage(newFilter, rotateDelta) {
    const rec = store.records.find((r) => r.id === activeRecordId);
    const page = rec && rec.pages[rec.activePageIdx];
    if (!page||rec.linkedJournalId)return;
    const originalIndex=rec.activePageIdx;
    if (newFilter) page.filterMode = newFilter;
    if (rotateDelta) page.rotation = ((page.rotation || 0) + rotateDelta + 360) % 360;

    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = page.originalDataUrl;
    });
    if(!store.records.includes(rec)||rec.pages[originalIndex]!==page||rec.linkedJournalId)return;
    const srcC = document.createElement('canvas');
    srcC.width = img.width;
    srcC.height = img.height;
    srcC.getContext('2d').drawImage(img, 0, 0);

    const warped = warpPerspective(srcC, page.corners, page.filterMode, page.rotation);
    // Invalidate coordinates derived from the previous image and store a new rendition.
    page.blobStored=false;
    for(const f of Object.values(rec.fields||{}))if(f.bbox?.pageIndex===originalIndex)f.bbox=null;
    if(rec.rawText)rec.ocrUncertain=true;
    page.width = warped.width;
    page.height = warped.height;
    page.borderCutoff = checkBorderCutoff(warped.getContext('2d').getImageData(0, 0, warped.width, warped.height));
    page.processedDataUrl = warped.toDataURL('image/jpeg', 0.84);
    rec.updatedAt = new Date().toISOString();
    rec.versions.push({ ts: rec.updatedAt, note: `Cắt/chỉnh ảnh (${page.filterMode}, xoay ${page.rotation}°)` });
    if(!saveStore()){
      statusMessage='Chưa lưu được ảnh đã chỉnh. Kiểm tra dung lượng và tải lại.';
      render();return;
    }
    logAudit('reprocess_page', rec.id, `filter=${page.filterMode} rot=${page.rotation}`);
    statusMessage = 'Đã chỉnh ảnh. Chạy lại OCR cục bộ để đối chiếu trước khi ghi sổ.';
    render();
  }


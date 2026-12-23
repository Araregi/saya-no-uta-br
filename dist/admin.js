const passInput = document.getElementById('admin-pass');
    const fileInput = document.getElementById('wp-file');
    const previewImg = document.getElementById('wp-preview');
    const statusBox = document.getElementById('admin-status');
    let tempObjUrl = null;

    function setStatus(msg) {
      statusBox.textContent = msg;
    }

    async function loadCurrent() {
      try {
        const res = await fetch('/api/wallpaper', { method: 'GET', cache: 'no-store' });
        if (res.ok) {
          const blob = await res.blob();
          if (tempObjUrl) URL.revokeObjectURL(tempObjUrl);
          tempObjUrl = URL.createObjectURL(blob);
          previewImg.src = tempObjUrl;
          setStatus(`Wallpaper personalizado ativo (${(blob.size / 1024).toFixed(0)} KB).`);
          return;
        }
      } catch {}
      previewImg.src = `/wallpaper.jpg?t=${Date.now()}`;
      setStatus('Usando o wallpaper padrão (/wallpaper.jpg).');
    }

    fileInput.onchange = () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      if (file.size > 4 * 1024 * 1024) {
        setStatus('Imagem muito grande. Escolha um arquivo de até 4 MB.');
        fileInput.value = '';
        return;
      }
      if (tempObjUrl) URL.revokeObjectURL(tempObjUrl);
      tempObjUrl = URL.createObjectURL(file);
      previewImg.src = tempObjUrl;
      setStatus(`Prévia pronta: ${file.name} (${(file.size / 1024).toFixed(0)} KB).`);
    };

    document.getElementById('btn-save-wp').onclick = async () => {
      const pass = passInput.value;
      if (!pass) return setStatus('Digite a senha de admin.');
      const file = fileInput.files && fileInput.files[0];
      if (!file) return setStatus('Escolha uma imagem primeiro.');
      if (file.size > 4 * 1024 * 1024) return setStatus('Imagem muito grande (máx. 4 MB).');

      setStatus('Enviando wallpaper para o Cloudflare KV...');
      try {
        const form = new FormData();
        form.append('file', file);
        const res = await fetch('/api/wallpaper', {
          method: 'POST',
          headers: { 'x-admin-password': pass },
          body: form,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          return setStatus(`Erro (${res.status}): ${data.error || 'Falha ao salvar.'}`);
        }
        fileInput.value = '';
        setStatus(`Wallpaper salvo! (${(data.size / 1024).toFixed(0)} KB) — já vale na tela de download.`);
      } catch (e) {
        setStatus(`Erro de rede: ${e.message}`);
      }
    };

    document.getElementById('btn-reset-wp').onclick = async () => {
      const pass = passInput.value;
      if (!pass) return setStatus('Digite a senha de admin para restaurar o padrão.');
      setStatus('Removendo wallpaper personalizado...');
      try {
        const res = await fetch('/api/wallpaper', {
          method: 'DELETE',
          headers: { 'x-admin-password': pass },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          return setStatus(`Erro (${res.status}): ${data.error || 'Falha ao remover.'}`);
        }
        if (tempObjUrl) { URL.revokeObjectURL(tempObjUrl); tempObjUrl = null; }
        previewImg.src = `/wallpaper.jpg?t=${Date.now()}`;
        fileInput.value = '';
        setStatus('Wallpaper restaurado para o padrão (/wallpaper.jpg).');
      } catch (e) {
        setStatus(`Erro de rede: ${e.message}`);
      }
    };

    loadCurrent();

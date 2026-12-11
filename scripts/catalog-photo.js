  async function prepareProductPhoto(file) {
    if (file.size > 40_000_000) throw new Error('Selecione uma foto de até 40 MB.');
    let source;
    let objectURL;
    try {
      try {
        if (typeof createImageBitmap === 'function') source = await createImageBitmap(file);
      } catch (_) { /* A decodificação pelo elemento de imagem cobre formatos suportados pelo navegador. */ }
      if (!source) {
        objectURL = URL.createObjectURL(file);
        const image = new Image();
        await new Promise((resolve, reject) => {
          image.onload = resolve;
          image.onerror = () => reject(new Error('Não foi possível abrir esta foto. Tente JPG, PNG ou WebP.'));
          image.src = objectURL;
        });
        source = image;
      }

      const width = source.naturalWidth || source.width;
      const height = source.naturalHeight || source.height;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const format = canvas.toDataURL('image/webp').startsWith('data:image/webp;base64,') ? 'webp' : 'jpeg';
      const context = canvas.getContext('2d', { alpha: format === 'webp' });
      if (!context || !width || !height) throw new Error('Não foi possível preparar esta foto.');
      const maxEncodedLength = 330_000; // Inclui Base64 e cabe no limite de 480.024 caracteres do catálogo.
      for (const maxSide of [1200, 1000, 820, 640, 480, 360]) {
        const scale = Math.min(1, maxSide / Math.max(width, height));
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        context.imageSmoothingQuality = 'high';
        if (format === 'jpeg') {
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.84, 0.72, 0.60, 0.48]) {
          const encoded = canvas.toDataURL('image/' + format, quality);
          if (!encoded.startsWith('data:image/' + format + ';base64,')) continue;
          if (encoded.length <= maxEncodedLength) return encoded;
        }
      }
      throw new Error('Não foi possível compactar esta foto. Tente outra imagem.');
    } finally {
      source?.close?.();
      if (objectURL) URL.revokeObjectURL(objectURL);
    }
  }

  let selectedPhotoURL;
  function releaseSelectedPhoto() {
    if (selectedPhotoURL) URL.revokeObjectURL(selectedPhotoURL);
    selectedPhotoURL = undefined;
  }
  function showSelectedPhoto() {
    const file = productForm.elements.photo.files[0];
    if (!file) return;
    releaseSelectedPhoto();
    showFieldStatus('product-status', 'Foto selecionada. Toque em Salvar produto para enviar.');
    const nextURL = URL.createObjectURL(file);
    selectedPhotoURL = nextURL;
    const preview = $('product-preview');
    const image = new Image();
    image.onload = () => {
      if (selectedPhotoURL !== nextURL) return;
      preview.src = nextURL;
      preview.hidden = false;
    };
    image.src = nextURL;
  }
  productForm.elements.photo.addEventListener('change', showSelectedPhoto);
  productDialog.addEventListener('close', releaseSelectedPhoto);

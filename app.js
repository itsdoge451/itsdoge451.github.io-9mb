const { createFFmpeg, fetchFile } = FFmpeg;
const ffmpeg = createFFmpeg({ log: true });
let ffmpegLoaded = false;
let currentFile = null;
let lastBlob = null;
let lastOutputName = null;

const browseBtn = document.getElementById('browseBtn');
const fileInput = document.getElementById('fileInput');
const compressBtn = document.getElementById('compressBtn');
const backBtn = document.getElementById('backBtn');
const downloadBtn = document.getElementById('downloadBtn');
const selectedFileNode = document.getElementById('selectedFile');
const targetSizeInput = document.getElementById('targetSize');
const statusNode = document.getElementById('status');
const resultInput = document.getElementById('resultInput');
const resultTarget = document.getElementById('resultTarget');
const resultSize = document.getElementById('resultSize');
const resultStatus = document.getElementById('resultStatus');

browseBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  if (!file) return;

  currentFile = file;
  selectedFileNode.textContent = file.name;
  compressBtn.disabled = false;
  statusNode.textContent = 'Ready to compress.';
});

compressBtn.addEventListener('click', async () => {
  if (!currentFile) return;

  const targetMb = Math.max(1, Number(targetSizeInput.value) || 9);
  resultTarget.textContent = `${targetMb} MB`;
  statusNode.textContent = 'Compressing... please wait.';
  compressBtn.disabled = true;
  browseBtn.disabled = true;
  backBtn.classList.add('hidden');
  downloadBtn.classList.add('hidden');
  resultStatus.textContent = 'Compressing...';
  resultInput.textContent = currentFile.name;

  try {
    const fileType = currentFile.type;
    if (fileType.startsWith('image/')) {
      await compressImage(currentFile, targetMb);
    } else if (fileType.startsWith('audio/') || fileType.startsWith('video/')) {
      await compressMedia(currentFile, targetMb);
    } else {
      throw new Error('Unsupported file type for web compression.');
    }

    statusNode.textContent = 'Compression finished.';
    resultSize.textContent = `${(lastBlob.size / (1024 * 1024)).toFixed(2)} MB`;
    resultStatus.textContent = 'Done';
    downloadBtn.href = URL.createObjectURL(lastBlob);
    downloadBtn.download = lastOutputName;
    downloadBtn.classList.remove('hidden');
    backBtn.classList.remove('hidden');
  } catch (error) {
    console.error(error);
    statusNode.textContent = 'Compression failed. See console for details.';
    resultStatus.textContent = 'Error';
  } finally {
    compressBtn.disabled = false;
    browseBtn.disabled = false;
  }
});

backBtn.addEventListener('click', () => {
  lastBlob = null;
  lastOutputName = null;
  resultInput.textContent = '-';
  resultSize.textContent = '-';
  resultStatus.textContent = 'Waiting to compress';
  statusNode.textContent = 'Ready to compress another file.';
  downloadBtn.classList.add('hidden');
  backBtn.classList.add('hidden');
});

async function compressImage(file, targetMb) {
  const targetBytes = targetMb * 1024 * 1024;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
  });
  URL.revokeObjectURL(url);

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);

  let quality = 0.9;
  let outputBlob = null;
  let outputMime = 'image/webp';
  let attempts = 0;

  while (attempts < 8) {
    outputBlob = await canvasToBlob(canvas, outputMime, quality);
    if (!outputBlob) throw new Error('Canvas compression failed.');
    if (outputBlob.size <= targetBytes || quality <= 0.15) break;
    quality -= 0.12;
    attempts += 1;
  }

  lastBlob = outputBlob;
  lastOutputName = `${file.name.replace(/\.[^/.]+$/, '')}-compressed.webp`;
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });
}

async function compressMedia(file, targetMb) {
  if (!ffmpegLoaded) {
    statusNode.textContent = 'Loading ffmpeg in browser, please wait...';
    await ffmpeg.load();
    ffmpegLoaded = true;
  }

  const targetBytes = targetMb * 1024 * 1024;
  const extension = file.type.startsWith('video/') ? 'mp4' : 'mp3';
  const inputName = `input-${Date.now()}${getExtension(file.name)}`;
  const outputName = `output-${Date.now()}.${extension}`;

  ffmpeg.FS('writeFile', inputName, await fetchFile(file));

  const duration = await getMediaDuration(file);
  const durationSeconds = Math.max(duration || 10, 1);
  const totalBits = Math.max(1, targetBytes * 8);
  const targetBps = totalBits / durationSeconds;
  const audioBps = Math.max(16_000, Math.min(128_000, Math.round(targetBps * 0.25)));
  const videoBps = Math.max(80_000, Math.round(targetBps - audioBps));

  if (file.type.startsWith('video/')) {
    await ffmpeg.run(
      '-i', inputName,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-b:v', `${Math.round(videoBps / 1000)}k`,
      '-c:a', 'aac',
      '-b:a', `${Math.round(audioBps / 1000)}k`,
      '-movflags', '+faststart',
      outputName
    );
  } else {
    await ffmpeg.run(
      '-i', inputName,
      '-c:a', 'libmp3lame',
      '-b:a', `${Math.round(audioBps / 1000)}k`,
      outputName
    );
  }

  const data = ffmpeg.FS('readFile', outputName);
  const mimeType = file.type.startsWith('video/') ? 'video/mp4' : 'audio/mpeg';
  lastBlob = new Blob([data.buffer], { type: mimeType });
  lastOutputName = `${file.name.replace(/\.[^/.]+$/, '')}-compressed.${extension}`;

  ffmpeg.FS('unlink', inputName);
  ffmpeg.FS('unlink', outputName);
}

function getExtension(filename) {
  const match = filename.match(/\.[^/.]+$/);
  return match ? match[0] : '';
}

async function getMediaDuration(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const media = document.createElement(file.type.startsWith('audio/') ? 'audio' : 'video');
    media.preload = 'metadata';
    media.src = url;
    media.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(media.duration);
    };
    media.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(10);
    };
  });
}

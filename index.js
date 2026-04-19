const express = require('express');
const ffmpeg = require('fluent-ffmpeg');
const axios = require('axios');
const fs = require('fs');
const { promisify } = require('util');
const stream = require('stream');
const pipeline = promisify(stream.pipeline);
const { tmpdir } = require('os');
const path = require('path');

const app = express();
app.use(express.json());

async function downloadFile(url, dest) {
  const response = await axios({ url, responseType: 'stream' });
  await pipeline(response.data, fs.createWriteStream(dest));
}

app.post('/create-slideshow', async (req, res) => {
  const { images, durations, width = 576, height = 1024 } = req.body;
  if (!images || !durations || images.length !== durations.length) {
    return res.status(400).json({ error: 'Invalid input' });
  }
  const tempDir = path.join(tmpdir(), Date.now().toString());
  fs.mkdirSync(tempDir);
  try {
    const imagePaths = [];
    for (let i = 0; i < images.length; i++) {
      const imgPath = path.join(tempDir, `img_${i}.jpg`);
      await downloadFile(images[i], imgPath);
      imagePaths.push(imgPath);
    }
    const outputPath = path.join(tempDir, 'output.mp4');
    let command = ffmpeg();
    for (let i = 0; i < imagePaths.length; i++) {
      command = command.input(imagePaths[i]).inputOptions([`-loop 1`, `-t ${durations[i]}`]);
    }
    const filterComplex = [];
    for (let i = 0; i < imagePaths.length; i++) {
      const offset = durations.slice(0, i).reduce((a,b)=>a+b,0);
      filterComplex.push(`[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=1,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,setpts=PTS+${offset}/TB[v${i}]`);
    }
    const concatInput = filterComplex.map((_,i)=>`[v${i}]`).join('');
    filterComplex.push(`${concatInput}concat=n=${imagePaths.length}:v=1:a=0,format=yuv420p[out]`);
    command = command.complexFilter(filterComplex, ['out']);
    command.output(outputPath).outputOptions(['-c:v libx264', '-pix_fmt yuv420p', '-movflags +faststart']);
    await new Promise((resolve, reject) => {
      command.on('end', resolve).on('error', reject).run();
    });
    const videoBuffer = fs.readFileSync(outputPath);
    const base64 = videoBuffer.toString('base64');
    res.json({ video_url: `data:video/mp4;base64,${base64}` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

app.listen(3000, () => console.log('FFmpeg API running on port 3000'));
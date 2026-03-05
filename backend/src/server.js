require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const express = require('express');
const cors    = require('cors');
const OpenAI  = require('openai');

const app  = express();
const port = process.env.PORT || 3001;

// ── CORS ──
const allowedOrigin = process.env.CORS_ORIGIN || '*';
app.use(cors({ origin: allowedOrigin }));
app.use(express.json());

// ── RATE LIMITING (in-memory, no deps needed) ──
const RATE_LIMIT  = parseInt(process.env.RATE_LIMIT_RPM)  || 10;  // requests per window
const RATE_WINDOW = parseInt(process.env.RATE_WINDOW_MS)  || 60000; // 1 minute
const rateMap = new Map();

function rateLimiter(req, res, next) {
  const ip  = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  let entry = rateMap.get(ip);

  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + RATE_WINDOW };
  }
  entry.count++;
  rateMap.set(ip, entry);

  if (entry.count > RATE_LIMIT) {
    const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
    res.set('Retry-After', retryAfter);
    return res.status(429).json({ error: `Слишком много запросов. Попробуйте через ${retryAfter} сек.` });
  }
  next();
}

// Clean up stale entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of rateMap) {
    if (now > entry.resetAt) rateMap.delete(ip);
  }
}, 300000);

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

app.post('/api/generate', rateLimiter, async (req, res) => {
  const { text, count = 6 } = req.body;

  if (!text || !text.trim()) {
    return res.status(400).json({ error: 'Текст обязателен' });
  }

  const slideCount = Math.min(Math.max(parseInt(count) || 6, 2), 15);

  const prompt = `Ты эксперт по созданию вирального контента для Instagram и TikTok.

Пользователь написал текст. Твоя задача:
1. Сделай его более уверенным, ёмким, убедительным
2. Раздели на ${slideCount} слайда карусели
3. Каждый слайд содержит:
   - title: короткий цепляющий заголовок (2-5 слов, ЗАГЛАВНЫМИ)
   - text: основная мысль (1-3 предложения максимум)
4. Первый слайд — крючок, последний — призыв к действию

Верни ТОЛЬКО JSON массив объектов, без пояснений:
[{"title": "ЗАГОЛОВОК", "text": "основной текст"}, ...]

Текст пользователя:
${text}`;

  try {
    const completion = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
    });

    const raw   = completion.choices[0].message.content.trim();
    const match = raw.match(/\[[\s\S]*\]/);
    if (!match) {
      return res.status(500).json({ error: 'Неожиданный формат ответа AI' });
    }

    const parsed = JSON.parse(match[0]);
    const slides = parsed.map(item =>
      typeof item === 'string'
        ? { title: '', text: item }
        : { title: item.title || '', text: item.text || '' }
    );
    res.json({ slides });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message || 'Ошибка OpenAI' });
  }
});

app.listen(port, () => {
  console.log(`Carsl backend running on http://localhost:${port}`);
  console.log(`CORS origin: ${allowedOrigin}`);
  console.log(`Rate limit: ${RATE_LIMIT} req / ${RATE_WINDOW}ms`);
});

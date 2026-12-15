const fs = require('fs');
const path = require('path');

class FlashcardStore {
  constructor(dataDir) {
    this.filePath = path.join(dataDir, 'flashcards.json');
  }

  loadData() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
        return {
          settings: {
            initialEase: 2.5,
            minEase: 1.3,
            graduatingIntervalDays: 1,
            easyBonus: 1.3,
            ...(parsed.settings || {})
          },
          cards: Array.isArray(parsed.cards) ? parsed.cards : [],
          assessmentHistory: Array.isArray(parsed.assessmentHistory) ? parsed.assessmentHistory : []
        };
      }
    } catch (err) {
      console.error(`[Smart Reader] Flashcard read failed (${err?.name || 'Error'})`);
    }
    return {
      settings: {
        initialEase: 2.5,
        minEase: 1.3,
        graduatingIntervalDays: 1,
        easyBonus: 1.3
      },
      cards: [],
      assessmentHistory: []
    };
  }

  saveData(data) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), 'utf-8');
    return data;
  }

  updateSettings(newSettings) {
    const data = this.loadData();
    data.settings = { ...data.settings, ...newSettings };
    return this.saveData(data);
  }

  recordAssessment(entry) {
    const data = this.loadData();
    data.assessmentHistory = [...(data.assessmentHistory || []), { ...entry, date: new Date().toISOString() }].slice(-1000);
    return this.saveData(data);
  }

  deleteBySourcePath(sourcePath) {
    const data = this.loadData();
    const before = data.cards.length + (data.assessmentHistory || []).length;
    data.cards = data.cards.filter(card => card.sourcePath !== sourcePath);
    data.assessmentHistory = (data.assessmentHistory || []).filter(entry => entry.sourcePath !== sourcePath);
    this.saveData(data);
    return before - data.cards.length - data.assessmentHistory.length;
  }

  addCards(inputs) {
    const data = this.loadData();
    const now = new Date().toISOString();
    const added = [];

    for (const item of inputs) {
      const card = {
        id: `fc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        format: item.format === 'cloze' ? 'cloze' : 'qa', // 'qa' | 'cloze'
        category: item.category || 'concept', // definition | identity | theorem | proof_technique | concept | explanation
        front: (item.front || '').trim(),
        back: (item.back || '').trim(),
        clozeText: (item.clozeText || '').trim(),
        sourceDoc: item.sourceDoc || '',
        sourcePath: item.sourcePath || '',
        page: item.page || null,
        tags: Array.isArray(item.tags) ? item.tags : ['smart-reader'],
        difficulty: item.difficulty || 'intermediate',
        // Spaced repetition state (mastery strictly starts at 0 — never marked mastered by AI generation)
        repetitions: 0,
        correctCount: 0,
        easeFactor: data.settings.initialEase,
        intervalDays: 0,
        nextReviewDate: now,
        mastery: 0,
        reviewHistory: [],
        createdAt: now
      };
      data.cards.unshift(card);
      added.push(card);
    }

    this.saveData(data);
    return added;
  }

  deleteCard(id) {
    const data = this.loadData();
    data.cards = data.cards.filter((c) => c.id !== id);
    this.saveData(data);
    return data.cards;
  }

  /**
   * SM-2 spaced repetition review.
   * quality: 0 (Again), 3 (Hard), 4 (Good), 5 (Easy)
   */
  reviewCard(id, quality, nowDate = new Date()) {
    const data = this.loadData();
    const idx = data.cards.findIndex((c) => c.id === id);
    if (idx < 0) throw new Error('Flashcard not found');

    const card = { ...data.cards[idx] };
    const cfg = data.settings;
    const q = Math.max(0, Math.min(5, Number(quality)));

    let reps = card.repetitions || 0;
    let interval = card.intervalDays || 0;
    let ease = card.easeFactor || cfg.initialEase;

    if (q < 3) {
      reps = 0;
      interval = 1;
    } else {
      if (reps === 0) {
        interval = cfg.graduatingIntervalDays || 1;
      } else if (reps === 1) {
        interval = 6;
      } else {
        interval = Math.round(interval * ease);
      }
      if (q === 5) {
        interval = Math.round(interval * (cfg.easyBonus || 1.3));
      }
      reps += 1;
      card.correctCount = (card.correctCount || 0) + 1;
    }

    ease = Math.max(
      cfg.minEase || 1.3,
      ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
    );

    const nextDate = new Date(nowDate.getTime() + interval * 86400 * 1000).toISOString();
    const history = [
      ...(card.reviewHistory || []),
      { date: nowDate.toISOString(), quality: q, intervalDays: interval }
    ];

    // Mastery estimate strictly derived from user review history & streak
    const totalReviews = history.length;
    const accuracy = totalReviews > 0 ? card.correctCount / totalReviews : 0;
    const streakFactor = Math.min(1, reps / 4);
    const mastery = Math.round(accuracy * 60 + streakFactor * 40);

    card.repetitions = reps;
    card.intervalDays = interval;
    card.easeFactor = Number(ease.toFixed(2));
    card.nextReviewDate = nextDate;
    card.reviewHistory = history;
    card.mastery = Math.min(100, Math.max(0, mastery));

    data.cards[idx] = card;
    this.saveData(data);
    return card;
  }

  exportAnkiTxt(cards) {
    const header = [
      '#separator:tab',
      '#html:true',
      '#tags column:3',
      '#notetype column:4'
    ];
    const escapeTab = (s) =>
      String(s || '')
        .replace(/\t/g, ' ')
        .replace(/\r?\n/g, '<br>');

    const rows = cards.map((c) => {
      const front = c.format === 'cloze' ? c.clozeText : c.front;
      const back =
        c.format === 'cloze'
          ? `${c.back || ''}${c.sourceDoc ? `<br><small>Source: ${c.sourceDoc}${c.page ? ` (p.${c.page})` : ''}</small>` : ''}`
          : `${c.back}${c.sourceDoc ? `<br><small>Source: ${c.sourceDoc}${c.page ? ` (p.${c.page})` : ''}</small>` : ''}`;
      const tags = (c.tags || []).map((t) => t.replace(/\s+/g, '_')).join(' ');
      return `${escapeTab(front)}\t${escapeTab(back)}\t${tags}\t${c.format === 'cloze' ? 'Cloze' : 'Basic'}`;
    });

    return [...header, ...rows].join('\n') + '\n';
  }
}

module.exports = { FlashcardStore };

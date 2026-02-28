// ── Host Logic ──────────────────────────────────────────────────────────

let gameCode = null;
let timerInterval = null;
let totalPlayers = 0;

// ── Initialize ──────────────────────────────────────────────────────────

socket.emit('host:create', (response) => {
  gameCode = response.code;
  $('#game-code').textContent = gameCode;

  // Build join URL
  const baseUrl = window.location.origin;
  const joinUrl = `${baseUrl}/player.html?code=${gameCode}`;
  $('#join-url').textContent = joinUrl;

  // QR Code via external API
  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(joinUrl)}`;
  $('#qr-code').src = qrUrl;
});

// ── Lobby Events ────────────────────────────────────────────────────────

socket.on('player:joined', ({ name, playerCount, players }) => {
  totalPlayers = playerCount;
  $('#player-count').textContent = playerCount;
  $('#start-btn').disabled = playerCount === 0;

  renderPlayerList(players);
});

socket.on('player:left', ({ name, playerCount }) => {
  totalPlayers = playerCount;
  $('#player-count').textContent = playerCount;
  $('#start-btn').disabled = playerCount === 0;

  // Remove chip
  const chips = $$('.player-chip');
  chips.forEach(chip => {
    if (chip.textContent === name) chip.remove();
  });
});

function renderPlayerList(players) {
  const list = $('#player-list');
  list.innerHTML = '';
  players.forEach(name => {
    const chip = document.createElement('div');
    chip.className = 'player-chip';
    chip.textContent = name;
    list.appendChild(chip);
  });
}

// ── Start Game ──────────────────────────────────────────────────────────

$('#start-btn').addEventListener('click', () => {
  socket.emit('host:start');
});

// ── Question Display ────────────────────────────────────────────────────

socket.on('question:show', (data) => {
  showScreen('question-screen');

  // Category mapping
  const catLabels = {
    geography: 'גיאוגרפיה',
    history: 'היסטוריה',
    holidays: 'חגים ומועדים',
    popculture: 'תרבות',
    language: 'שפה',
    science: 'מדע וטבע',
    food: 'אוכל',
    sports: 'ספורט',
    music: 'מוזיקה',
    israel: 'ישראל',
    general: 'ידע כללי',
  };

  $('#q-category').textContent = catLabels[data.category] || data.category;
  $('#q-number').textContent = `שאלה ${data.questionNumber} מתוך ${data.totalQuestions}`;
  $('#q-text').textContent = data.question;

  // Set answers
  data.answers.forEach((ans, i) => {
    const card = $(`#answer-${i}`);
    card.textContent = ans;
    card.className = 'answer-card';
  });

  // Reset counter
  $('#answered-count').textContent = '0';
  $('#total-players').textContent = totalPlayers;

  // Start timer
  startTimer(data.duration);
});

// ── Timer ───────────────────────────────────────────────────────────────

function startTimer(duration) {
  if (timerInterval) clearInterval(timerInterval);

  let timeLeft = duration;
  const circumference = 2 * Math.PI * 44; // r=44

  $('#timer-number').textContent = timeLeft;
  $('#timer-number').classList.remove('warning');
  $('#timer-progress').style.strokeDashoffset = '0';

  timerInterval = setInterval(() => {
    timeLeft--;
    $('#timer-number').textContent = Math.max(0, timeLeft);

    // Update ring
    const progress = 1 - timeLeft / duration;
    $('#timer-progress').style.strokeDashoffset = String(circumference * progress);

    // Warning state
    if (timeLeft <= 5) {
      $('#timer-number').classList.add('warning');
    }

    if (timeLeft <= 0) {
      clearInterval(timerInterval);
    }
  }, 1000);
}

// ── Answer Count ────────────────────────────────────────────────────────

socket.on('answer:count', ({ count, total }) => {
  $('#answered-count').textContent = count;
  totalPlayers = total;
  $('#total-players').textContent = total;
});

// ── Question Results ────────────────────────────────────────────────────

socket.on('question:results', ({ correctAnswer, distribution, leaderboard, isLastQuestion }) => {
  if (timerInterval) clearInterval(timerInterval);

  // Highlight correct/wrong answers
  for (let i = 0; i < 4; i++) {
    const card = $(`#answer-${i}`);
    if (i === correctAnswer) {
      card.classList.add('correct');
    } else {
      card.classList.add('wrong');
    }
  }

  // After 2 seconds, show results screen
  setTimeout(() => {
    showScreen('results-screen');

    // Render distribution bars
    renderDistribution(distribution);

    // Render leaderboard
    renderLeaderboard(leaderboard, '#leaderboard');

    // Update next button
    if (isLastQuestion) {
      $('#next-btn').textContent = 'תוצאות סופיות';
    } else {
      $('#next-btn').textContent = 'שאלה הבאה';
    }
  }, 2500);
});

function renderDistribution(distribution) {
  const container = $('#distribution');
  container.innerHTML = '';
  const max = Math.max(...distribution, 1);
  const answerLabels = ['A', 'B', 'C', 'D'];

  distribution.forEach((count, i) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'dist-bar-wrapper';

    const bar = document.createElement('div');
    bar.className = 'dist-bar';
    bar.style.height = `${(count / max) * 120}px`;
    bar.textContent = count;

    const label = document.createElement('div');
    label.className = 'dist-label';
    label.textContent = answerLabels[i];

    wrapper.appendChild(bar);
    wrapper.appendChild(label);
    container.appendChild(wrapper);
  });
}

function renderLeaderboard(leaderboard, selector) {
  const container = $(selector);
  container.innerHTML = '';

  leaderboard.forEach((entry, i) => {
    const row = document.createElement('div');
    row.className = 'leaderboard-row';
    row.style.animationDelay = `${i * 0.1}s`;

    const position = document.createElement('div');
    position.className = 'leaderboard-position';
    position.textContent = i + 1;

    const name = document.createElement('div');
    name.className = 'leaderboard-name';
    name.textContent = entry.name;

    const score = document.createElement('div');
    score.className = 'leaderboard-score';
    score.textContent = entry.score.toLocaleString();

    row.appendChild(position);
    row.appendChild(name);
    row.appendChild(score);
    container.appendChild(row);
  });
}

// ── Next Question ───────────────────────────────────────────────────────

$('#next-btn').addEventListener('click', () => {
  socket.emit('host:next');
});

// ── Game Finished ───────────────────────────────────────────────────────

socket.on('game:finished', ({ leaderboard, podium }) => {
  showScreen('finished-screen');
  renderPodium(podium);
  renderLeaderboard(leaderboard, '#final-leaderboard');
  launchConfetti(5000);
});

function renderPodium(podium) {
  const container = $('#podium');
  container.innerHTML = '';

  // Display order: 2nd, 1st, 3rd
  const order = [1, 0, 2];
  const placeLabels = ['1', '2', '3'];

  order.forEach(i => {
    if (!podium[i]) return;

    const place = document.createElement('div');
    place.className = 'podium-place';

    const name = document.createElement('div');
    name.className = 'podium-name';
    name.textContent = podium[i].name;

    const score = document.createElement('div');
    score.className = 'podium-score';
    score.textContent = podium[i].score.toLocaleString();

    const bar = document.createElement('div');
    bar.className = 'podium-bar';
    bar.textContent = placeLabels[i];

    place.appendChild(name);
    place.appendChild(score);
    place.appendChild(bar);
    container.appendChild(place);
  });
}

// ── Play Again ──────────────────────────────────────────────────────────

$('#play-again-btn').addEventListener('click', () => {
  socket.emit('host:playAgain');
});

socket.on('game:reset', ({ players }) => {
  showScreen('lobby-screen');
  totalPlayers = players.length;
  $('#player-count').textContent = totalPlayers;
  $('#start-btn').disabled = totalPlayers === 0;
  renderPlayerList(players);
  $('#next-btn').textContent = 'שאלה הבאה';
});

// ── Disconnection & Reconnection ────────────────────────────────────────

socket.on('disconnect', () => {
  // Don't panic - socket.io will auto-reconnect and we'll reclaim the game
});

socket.on('connect', () => {
  if (!gameCode) return; // First connect, handled by host:create

  // Reconnect: reclaim the game with our code
  socket.emit('host:reconnect', { code: gameCode }, (response) => {
    if (response.error) {
      showScreen('disconnected-screen');
      return;
    }
    // Successfully reclaimed - restore UI to the right screen
    totalPlayers = response.playerCount;
    $('#player-count').textContent = totalPlayers;
    renderPlayerList(response.players);

    if (response.state === 'lobby') {
      showScreen('lobby-screen');
      $('#start-btn').disabled = totalPlayers === 0;
    } else if (response.state === 'finished') {
      // Game ended while we were away - just show lobby for play-again
      showScreen('lobby-screen');
      $('#start-btn').disabled = totalPlayers === 0;
    }
    // For playing/revealing/leaderboard states the server will send
    // the next event (question:show, question:results, etc.) naturally
  });
});

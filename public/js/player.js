// ── Player Logic ────────────────────────────────────────────────────────

let playerName = '';
let currentScore = 0;
let hasAnswered = false;

// ── Auto-fill code from URL ─────────────────────────────────────────────

const urlParams = new URLSearchParams(window.location.search);
const codeFromUrl = urlParams.get('code');
if (codeFromUrl) {
  $('#code-input').value = codeFromUrl;
  $('#name-input').focus();
}

// ── Join Game ───────────────────────────────────────────────────────────

$('#join-btn').addEventListener('click', joinGame);
$('#name-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinGame();
});
$('#code-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('#name-input').focus();
});

function joinGame() {
  const code = $('#code-input').value.trim();
  const name = $('#name-input').value.trim();

  if (!code || code.length !== 4) {
    $('#join-error').textContent = 'נא להזין קוד בן 4 ספרות';
    return;
  }
  if (!name) {
    $('#join-error').textContent = 'נא להזין כינוי';
    return;
  }

  $('#join-error').textContent = '';
  $('#join-btn').disabled = true;

  socket.emit('player:join', { code, name }, (response) => {
    $('#join-btn').disabled = false;

    if (response.error) {
      $('#join-error').textContent = response.error;
      return;
    }

    playerName = name;
    $('#player-name-display').textContent = name;

    if (response.reconnected) {
      currentScore = response.score || 0;
      // Will get next question from server
    }

    showScreen('waiting-screen');
  });
}

// ── Question Received ───────────────────────────────────────────────────

socket.on('question:show', (data) => {
  showScreen('question-player-screen');
  hasAnswered = false;

  $('#p-q-number').textContent = `שאלה ${data.questionNumber} מתוך ${data.totalQuestions}`;
  $('#p-q-text').textContent = data.question;

  // Show answer buttons, hide locked state
  show($('#player-answers'));
  hide($('#locked-state'));

  // Set up answer buttons
  const buttons = $$('.answer-btn');
  buttons.forEach((btn, i) => {
    btn.textContent = data.answers[i];
    btn.className = 'answer-btn';
    btn.disabled = false;
  });
});

// ── Answer Selection ────────────────────────────────────────────────────

$$('.answer-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (hasAnswered) return;
    hasAnswered = true;

    const index = parseInt(btn.dataset.index);

    // Visual selection
    btn.classList.add('selected');
    $$('.answer-btn').forEach(b => {
      b.disabled = true;
    });

    // Send answer
    socket.emit('player:answer', { answerIndex: index });
  });
});

// ── Answer Received Confirmation ────────────────────────────────────────

socket.on('answer:received', () => {
  // Show locked state
  hide($('#player-answers'));
  show($('#locked-state'));
});

// ── Answer Result ───────────────────────────────────────────────────────

socket.on('answer:result', (data) => {
  showScreen('result-screen');
  currentScore = data.totalScore;

  const feedback = $('#result-feedback');

  if (data.isCorrect) {
    feedback.className = 'result-feedback result-correct';
    $('#result-icon').textContent = '✓';
    $('#result-icon').style.color = 'var(--success)';
    $('#result-points').textContent = `+${data.points}`;
    $('#result-points').style.color = 'var(--success)';

    let detail = '';
    if (data.speedBonus > 0) detail += `בונוס מהירות: +${data.speedBonus}`;
    if (data.streakBonus > 0) detail += (detail ? ' | ' : '') + `בונוס רצף: +${data.streakBonus}`;
    $('#result-detail').textContent = detail;
  } else {
    feedback.className = 'result-feedback result-wrong';
    $('#result-icon').textContent = '✗';
    $('#result-icon').style.color = 'var(--error)';
    $('#result-points').textContent = 'לא נכון';
    $('#result-points').style.color = 'var(--error)';
    $('#result-detail').textContent = '';
  }

  // Streak
  const streakContainer = $('#streak-container');
  streakContainer.innerHTML = '';
  if (data.streak >= 2) {
    const badge = document.createElement('div');
    badge.className = 'streak-badge';
    badge.textContent = `🔥 רצף של ${data.streak}!`;
    streakContainer.appendChild(badge);
  }

  // Position
  if (data.position > 0) {
    $('#player-position').innerHTML = `מקום <span>${data.position}</span>`;
  }

  // Total score
  $('#total-score').textContent = currentScore.toLocaleString();
});

// ── Game Finished ───────────────────────────────────────────────────────

socket.on('game:finished', ({ leaderboard, podium }) => {
  showScreen('gameover-screen');

  $('#final-score').textContent = currentScore.toLocaleString();

  // Find player's position
  const position = leaderboard.findIndex(p => p.name === playerName) + 1;

  if (position === 1) {
    $('#final-position').textContent = '🥇';
    $('#final-message').textContent = 'מקום ראשון! מדהים!';
    launchConfetti(4000);
  } else if (position === 2) {
    $('#final-position').textContent = '🥈';
    $('#final-message').textContent = 'מקום שני! כל הכבוד!';
    launchConfetti(3000);
  } else if (position === 3) {
    $('#final-position').textContent = '🥉';
    $('#final-message').textContent = 'מקום שלישי! יפה מאוד!';
    launchConfetti(2000);
  } else if (position > 0) {
    $('#final-position').textContent = position;
    $('#final-message').textContent = 'משחק טוב!';
  }
});

// ── Game Reset (Play Again) ─────────────────────────────────────────────

socket.on('game:reset', () => {
  currentScore = 0;
  showScreen('waiting-screen');
});

// ── Disconnection ───────────────────────────────────────────────────────

socket.on('game:ended', ({ reason }) => {
  showScreen('disconnect-screen');
  $('#disconnect-reason').textContent = reason;
});

socket.on('disconnect', () => {
  // Socket.IO will auto-reconnect
});

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

// Load questions
const questions = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'questions', 'questions.json'), 'utf-8')
);

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));

// Health endpoint
app.get('/health', (req, res) => res.json({ status: 'ok' }));

// ── Game State ──────────────────────────────────────────────────────────────

const games = {}; // gameCode -> game object

function generateCode() {
  let code;
  do {
    code = String(Math.floor(1000 + Math.random() * 9000));
  } while (games[code]);
  return code;
}

function createGame(hostSocketId) {
  const code = generateCode();
  const game = {
    code,
    hostSocketId,
    players: {},          // socketId -> { name, score, streak, answers }
    state: 'lobby',       // lobby | playing | revealing | leaderboard | finished
    currentQuestionIndex: -1,
    currentQuestion: null,
    questionOrder: [],
    questionCount: 15,
    questionTimeout: null,
    questionStartTime: null,
    questionDuration: 20000, // 20 seconds
    answersThisRound: {},
    createdAt: Date.now(),
  };
  games[code] = game;
  return game;
}

function selectQuestions(count) {
  const shuffled = [...questions].sort(() => Math.random() - 0.5);
  // Try to get a mix of categories
  const categories = [...new Set(questions.map(q => q.category))];
  const selected = [];
  let catIndex = 0;

  // Round-robin from categories for variety
  while (selected.length < count && shuffled.length > 0) {
    const cat = categories[catIndex % categories.length];
    const idx = shuffled.findIndex(q => q.category === cat);
    if (idx !== -1) {
      selected.push(shuffled.splice(idx, 1)[0]);
    }
    catIndex++;
    // Fallback: if we cycled through all categories without finding enough
    if (catIndex > categories.length * count) {
      // Just fill with whatever's left
      while (selected.length < count && shuffled.length > 0) {
        selected.push(shuffled.shift());
      }
      break;
    }
  }

  // Ramp difficulty: easy first, hard last
  const diffOrder = { easy: 0, medium: 1, hard: 2 };
  selected.sort((a, b) => (diffOrder[a.difficulty] || 1) - (diffOrder[b.difficulty] || 1));

  return selected;
}

function calculateScore(isCorrect, timeElapsed, questionDuration, streak) {
  if (!isCorrect) return { points: 0, speedBonus: 0, streakBonus: 0 };

  const base = 1000;
  const timeFraction = Math.max(0, 1 - timeElapsed / questionDuration);
  const speedBonus = Math.round(500 * timeFraction);
  const streakBonus = streak >= 2 ? (streak - 1) * 100 : 0;

  return {
    points: base + speedBonus + streakBonus,
    speedBonus,
    streakBonus,
  };
}

function getLeaderboard(game) {
  return Object.values(game.players)
    .map(p => ({ name: p.name, score: p.score, streak: p.streak }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);
}

function getPlayerCount(game) {
  return Object.keys(game.players).length;
}

function cleanupGame(code) {
  const game = games[code];
  if (game) {
    if (game.questionTimeout) clearTimeout(game.questionTimeout);
    if (game.hostDisconnectTimer) clearTimeout(game.hostDisconnectTimer);
    delete games[code];
  }
}

// Cleanup stale games every 30 minutes
setInterval(() => {
  const now = Date.now();
  for (const code of Object.keys(games)) {
    if (now - games[code].createdAt > 2 * 60 * 60 * 1000) { // 2 hours
      cleanupGame(code);
    }
  }
}, 30 * 60 * 1000);

// ── Socket.IO ───────────────────────────────────────────────────────────────

io.on('connection', (socket) => {

  // ── Host Events ─────────────────────────────────────────────────────────

  socket.on('host:create', (callback) => {
    const game = createGame(socket.id);
    socket.join(game.code);
    socket.gameCode = game.code;
    socket.role = 'host';
    callback({ code: game.code });
  });

  socket.on('host:reconnect', ({ code }, callback) => {
    const game = games[code];
    if (!game) {
      return callback({ error: 'המשחק לא נמצא' });
    }

    // Clear the disconnect timer
    if (game.hostDisconnectTimer) {
      clearTimeout(game.hostDisconnectTimer);
      game.hostDisconnectTimer = null;
    }

    // Update host socket
    game.hostSocketId = socket.id;
    socket.join(code);
    socket.gameCode = code;
    socket.role = 'host';

    callback({
      success: true,
      state: game.state,
      players: Object.values(game.players).map(p => p.name),
      playerCount: getPlayerCount(game),
      questionNumber: game.currentQuestionIndex + 1,
      totalQuestions: game.questionOrder.length,
    });
  });

  socket.on('host:start', () => {
    const game = findGameByHost(socket.id);
    if (!game || game.state !== 'lobby') return;
    if (getPlayerCount(game) === 0) return;

    game.questionOrder = selectQuestions(game.questionCount);
    game.state = 'playing';
    sendNextQuestion(game);
  });

  socket.on('host:next', () => {
    const game = findGameByHost(socket.id);
    if (!game) return;
    if (game.state === 'leaderboard') {
      sendNextQuestion(game);
    }
  });

  socket.on('host:playAgain', () => {
    const game = findGameByHost(socket.id);
    if (!game) return;

    // Reset game state
    game.state = 'lobby';
    game.currentQuestionIndex = -1;
    game.currentQuestion = null;
    game.questionOrder = [];
    game.answersThisRound = {};
    if (game.questionTimeout) clearTimeout(game.questionTimeout);

    // Reset player scores
    for (const player of Object.values(game.players)) {
      player.score = 0;
      player.streak = 0;
      player.answers = [];
    }

    io.to(game.code).emit('game:reset', {
      players: Object.values(game.players).map(p => p.name),
    });
  });

  // ── Player Events ───────────────────────────────────────────────────────

  socket.on('player:join', ({ code, name }, callback) => {
    const game = games[code];
    if (!game) {
      return callback({ error: 'קוד משחק לא נמצא' });
    }
    if (game.state !== 'lobby') {
      // Allow reconnection by name
      const existing = Object.values(game.players).find(p => p.name === name);
      if (existing) {
        // Reconnect
        const oldSocketId = Object.keys(game.players).find(
          id => game.players[id].name === name
        );
        if (oldSocketId) {
          game.players[socket.id] = game.players[oldSocketId];
          delete game.players[oldSocketId];
        }
        socket.join(code);
        callback({ success: true, reconnected: true, score: existing.score });
        return;
      }
      return callback({ error: 'המשחק כבר התחיל' });
    }

    // Check duplicate name
    const nameExists = Object.values(game.players).some(p => p.name === name);
    if (nameExists) {
      return callback({ error: 'השם הזה כבר תפוס' });
    }

    game.players[socket.id] = {
      name,
      score: 0,
      streak: 0,
      answers: [],
    };

    socket.join(code);
    callback({ success: true });

    // Notify host
    io.to(game.hostSocketId).emit('player:joined', {
      name,
      playerCount: getPlayerCount(game),
      players: Object.values(game.players).map(p => p.name),
    });
  });

  socket.on('player:answer', ({ answerIndex }) => {
    const game = findGameByPlayer(socket.id);
    if (!game || game.state !== 'playing') return;
    if (game.answersThisRound[socket.id] !== undefined) return; // Already answered

    const timeElapsed = Date.now() - game.questionStartTime;
    game.answersThisRound[socket.id] = {
      answerIndex,
      timeElapsed,
    };

    // Notify host of answer count
    io.to(game.hostSocketId).emit('answer:count', {
      count: Object.keys(game.answersThisRound).length,
      total: getPlayerCount(game),
    });

    // Acknowledge to player
    socket.emit('answer:received');

    // If all players answered, end question early
    if (Object.keys(game.answersThisRound).length >= getPlayerCount(game)) {
      if (game.questionTimeout) clearTimeout(game.questionTimeout);
      endQuestion(game);
    }
  });

  // ── Disconnection ───────────────────────────────────────────────────────

  socket.on('disconnect', () => {
    // Check if host disconnected
    const hostedGame = findGameByHost(socket.id);
    if (hostedGame) {
      // Grace period - give host 2 minutes to reconnect
      hostedGame.hostDisconnectTimer = setTimeout(() => {
        io.to(hostedGame.code).emit('game:ended', { reason: 'המנחה התנתק' });
        cleanupGame(hostedGame.code);
      }, 2 * 60 * 1000);
      return;
    }

    // Check if player disconnected
    const game = findGameByPlayer(socket.id);
    if (game) {
      const player = game.players[socket.id];
      if (player) {
        io.to(game.hostSocketId).emit('player:left', {
          name: player.name,
          playerCount: getPlayerCount(game) - 1,
        });
        // Keep player data for reconnection during active game
        if (game.state === 'lobby') {
          delete game.players[socket.id];
        }
      }
    }
  });
});

// ── Game Logic ────────────────────────────────────────────────────────────

function findGameByHost(socketId) {
  return Object.values(games).find(g => g.hostSocketId === socketId);
}

function findGameByPlayer(socketId) {
  return Object.values(games).find(g => g.players[socketId]);
}

function sendNextQuestion(game) {
  game.currentQuestionIndex++;

  if (game.currentQuestionIndex >= game.questionOrder.length) {
    endGame(game);
    return;
  }

  const q = game.questionOrder[game.currentQuestionIndex];
  game.currentQuestion = q;
  game.answersThisRound = {};
  game.state = 'playing';
  game.questionStartTime = Date.now();

  // Send question to everyone (without correct answer)
  io.to(game.code).emit('question:show', {
    questionNumber: game.currentQuestionIndex + 1,
    totalQuestions: game.questionOrder.length,
    question: q.question,
    answers: q.answers,
    category: q.category,
    difficulty: q.difficulty,
    duration: game.questionDuration / 1000,
  });

  // Set timer to end question
  game.questionTimeout = setTimeout(() => {
    endQuestion(game);
  }, game.questionDuration);
}

function endQuestion(game) {
  game.state = 'revealing';
  const q = game.currentQuestion;
  const correctIndex = q.correctAnswer;

  // Calculate scores and build distribution
  const distribution = [0, 0, 0, 0];
  const playerResults = [];

  for (const [socketId, player] of Object.entries(game.players)) {
    const answer = game.answersThisRound[socketId];
    let isCorrect = false;
    let points = 0;
    let speedBonus = 0;
    let streakBonus = 0;

    if (answer) {
      distribution[answer.answerIndex]++;
      isCorrect = answer.answerIndex === correctIndex;
    }

    if (isCorrect) {
      player.streak++;
      const result = calculateScore(
        true,
        answer.timeElapsed,
        game.questionDuration,
        player.streak
      );
      points = result.points;
      speedBonus = result.speedBonus;
      streakBonus = result.streakBonus;
      player.score += points;
    } else {
      player.streak = 0;
    }

    player.answers.push({
      questionIndex: game.currentQuestionIndex,
      answerIndex: answer ? answer.answerIndex : -1,
      isCorrect,
      points,
    });

    playerResults.push({
      socketId,
      name: player.name,
      isCorrect,
      points,
      speedBonus,
      streakBonus,
      totalScore: player.score,
      streak: player.streak,
    });
  }

  // Send results to host
  io.to(game.hostSocketId).emit('question:results', {
    correctAnswer: correctIndex,
    distribution,
    leaderboard: getLeaderboard(game),
    isLastQuestion: game.currentQuestionIndex >= game.questionOrder.length - 1,
  });

  // Send individual results to each player
  for (const result of playerResults) {
    const playerSocket = io.sockets.sockets.get(result.socketId);
    if (playerSocket) {
      playerSocket.emit('answer:result', {
        isCorrect: result.isCorrect,
        correctAnswer: correctIndex,
        points: result.points,
        speedBonus: result.speedBonus,
        streakBonus: result.streakBonus,
        totalScore: result.totalScore,
        streak: result.streak,
        position: getLeaderboard(game).findIndex(p => p.name === result.name) + 1,
      });
    }
  }

  game.state = 'leaderboard';
}

function endGame(game) {
  game.state = 'finished';
  const leaderboard = getLeaderboard(game);

  io.to(game.code).emit('game:finished', {
    leaderboard,
    podium: leaderboard.slice(0, 3),
  });
}

// ── Start Server ──────────────────────────────────────────────────────────

server.listen(PORT, () => {
  console.log(`🏠 mamad server running on http://localhost:${PORT}`);
});

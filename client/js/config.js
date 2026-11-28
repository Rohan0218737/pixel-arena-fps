window.GAME_CONFIG = {
  SERVER_URL: (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? 'http://localhost:3000'
    : 'https://pixel-arena-fps.onrender.com',
  MAX_PLAYERS: 12,
  BASE_SPEED: 11.0,
  JUMP_FORCE: 9.2,
  GRAVITY: 24.0
};

import test from 'node:test';
import assert from 'node:assert/strict';
import { launch, newGame, pause, step } from '../js/game/pinball.mjs';
import { createRaidRecorder, MAX_RAID_GROUPS, MAX_RAID_TICKS, RAID_VERSION, replayRaidScore } from '../js/game/raid-score.mjs';

test('a completed three-ball game with flips, a pause and a raid replays to its score only on its own seed', () => {
  const seed = 1;
  const game = newGame(seed);
  const tape = createRaidRecorder();
  for (let tick = 0; game.phase !== 'over'; tick++) {
    if (game.phase !== 'playing') launch(game);
    if (tick === 200) {
      pause(game);
      for (let n = 0; n < 20; n++) step(game);
      game.phase = 'playing';
    }
    for (let side = 0; side < 2; side++) {
      const ball = game.ball;
      const inLane = side === 0 ? ball.x < 187 : ball.x >= 187;
      game.held[side] = !game.raids && ((inLane && ball.y > 478 && ball.vy > 10) ||
        (game.held[side] && ball.y > 460 && ball.y < 545 && game.lift[side] < 1));
    }
    assert.ok(tape.record(game.held));
    step(game);
  }
  assert.equal(game.number, 3);
  assert.equal(game.raids, 1);
  assert.ok(tape.history.length > 1);
  assert.equal(replayRaidScore(tape.history, RAID_VERSION, seed), game.score);
  // The same inputs on another plunger seed, or without one, do not reproduce the game.
  for (const other of [2, 0, 0xFFFFFFFF, seed ^ 0x80000000]) {
    assert.notEqual(replayRaidScore(tape.history, RAID_VERSION, other), game.score, 'seed ' + other);
  }
  assert.equal(replayRaidScore(tape.history, RAID_VERSION), null);
});

test('seeded plungers stay within the serve range that reaches the main field', () => {
  for (let seed = 0; seed < 2000; seed++) {
    const game = newGame(seed * 2654435761 >>> 0);
    for (let ball = 1; ball <= 3; ball++) {
      Object.assign(game, {number: ball, phase: 'serve'});
      launch(game);
      const base = 1020 + (ball - 1) * 31;
      assert.ok(Math.abs(-game.ball.vy - base) <= 30, 'seed ' + seed + ' ball ' + ball);
    }
  }
  for (const speed of [990, 1020, 1051, 1082, 1112]) {
    const game = newGame();
    launch(game);
    game.ball.vy = -speed;
    for (let tick = 0; tick < 240 && !(game.entered && game.ball.x < 340); tick++) step(game);
    assert.ok(game.entered && game.ball.x < 340, 'speed ' + speed);
  }
});

test('a seeded ball resting on the closed launch gate is nudged back into play', () => {
  // Seed 258 parks ball two on top of the gate, out of reach of both flippers.
  const game = newGame(258);
  let stalled = 0, longest = 0;
  for (let tick = 0; tick < MAX_RAID_TICKS && game.phase !== 'over'; tick++) {
    if (game.phase !== 'playing') launch(game);
    step(game);
    const still = Math.hypot(game.ball.vx, game.ball.vy) < 10 && game.ball.y < 470;
    stalled = still ? stalled + 1 : 0;
    longest = Math.max(longest, stalled);
  }
  assert.equal(game.phase, 'over');
  assert.ok(longest < 240 * 3, 'stalled for ' + longest + ' ticks');
  // Unseeded version 1 physics has no ball search, so its published replays are unchanged.
  assert.equal(replayRaidScore([31340], 1), 600);
});

test('version 1 accepts the published idle replay and requires the exact last tick', () => {
  assert.equal(replayRaidScore([31340], 1), 600);
  for (const history of [[31336], [31344], [31340, 5], [4, 31336], [], null,
    [2], [4.5], ['31340'], [MAX_RAID_TICKS * 4 + 4], Array(MAX_RAID_GROUPS + 1).fill(5)]) {
    assert.equal(replayRaidScore(history, 1), null);
    assert.equal(replayRaidScore(history, 2, 424242), null);
  }
  assert.equal(replayRaidScore([31340], 2), null);
  assert.equal(replayRaidScore([31340], 1, 5), null);
  for (const seed of [-1, 2.5, 2 ** 32, '5', null]) assert.equal(replayRaidScore([28504], 2, seed), null);
  assert.equal(replayRaidScore([28504], 2, 424242), 2600);
});

test('recording coalesces inputs and stops permanently at the server limits', () => {
  const switches = createRaidRecorder();
  for (let n = 0; n < MAX_RAID_GROUPS; n++) assert.ok(switches.record([Boolean(n % 2), true]));
  assert.equal(switches.history.length, MAX_RAID_GROUPS);
  assert.equal(switches.record([false, false]), false);
  assert.equal(switches.record([true, true]), false);

  const held = createRaidRecorder();
  for (let n = 0; n < MAX_RAID_TICKS; n++) assert.ok(held.record([true, true]));
  assert.deepEqual(held.history, [MAX_RAID_TICKS * 4 + 3]);
  assert.equal(held.record([true, true]), false);
});

/**
 * 操作: キーボード＋マウス（PC）とタッチ（スマホ）。
 * PC: WASD 移動 / マウス視点（ドラッグまたはポインターロック）/ Space ジャンプ / Shift 走る / E インタラクト / V 視点切替 / M ワープ
 * スマホ: 左スティック移動 / 右ドラッグ視点 / ボタンで 視点切替・ジャンプ・インタラクト・走る・ワープ
 */

export class InputController {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.onLockChange = options.onPointerLockChange ?? (() => {});
    this.keys = new Set();
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.jumpQueued = false;
    this.interactQueued = false;
    this.viewQueued = false;
    this.warpQueued = false;
    this.joystick = { x: 0, y: 0 };
    this.runTouch = false;
    this.modalOpen = false;
    this.mouseDragging = false;
    this.lastMouse = null;
    this.lookPointerId = null;
    this.lastLook = null;
    this.joyPointerId = null;
    this.touch =
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
      (navigator.maxTouchPoints ?? 0) > 0 ||
      new URLSearchParams(location.search).has('touch');
    document.body.classList.toggle('touch', this.touch);

    this.onKeyDown = (ev) => {
      if (this.modalOpen) return;
      if (ev.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target.tagName)) return;
      const code = ev.code;
      this.keys.add(code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) ev.preventDefault();
      if (ev.repeat) return;
      if (code === 'Space') this.jumpQueued = true;
      if (code === 'KeyE') this.interactQueued = true;
      if (code === 'KeyV') this.viewQueued = true;
      if (code === 'KeyM') this.warpQueued = true;
    };
    this.onKeyUp = (ev) => this.keys.delete(ev.code);
    this.onBlur = () => this.reset();

    this.onMouseDown = (ev) => {
      if (this.modalOpen || this.touch) return;
      this.mouseDragging = true;
      this.lastMouse = { x: ev.clientX, y: ev.clientY };
      if (document.pointerLockElement !== this.canvas && this.canvas.requestPointerLock) {
        try {
          const res = this.canvas.requestPointerLock();
          if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch {
          /* ポインターロック不可の環境ではドラッグで視点操作 */
        }
      }
    };
    this.onMouseMove = (ev) => {
      if (document.pointerLockElement === this.canvas) {
        this.lookYaw -= (ev.movementX ?? 0) * 0.0022;
        this.lookPitch -= (ev.movementY ?? 0) * 0.002;
        this.lookPitch = Math.max(-1.15, Math.min(0.55, this.lookPitch));
        return;
      }
      if (!this.mouseDragging || !this.lastMouse) return;
      const dx = ev.clientX - this.lastMouse.x;
      const dy = ev.clientY - this.lastMouse.y;
      this.lastMouse = { x: ev.clientX, y: ev.clientY };
      this.lookYaw -= dx * 0.004;
      this.lookPitch -= dy * 0.003;
      this.lookPitch = Math.max(-1.15, Math.min(0.55, this.lookPitch));
    };
    this.onMouseUp = () => {
      this.mouseDragging = false;
      this.lastMouse = null;
    };
    this.handlePointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      this.onLockChange(this.pointerLocked);
    };

    // タッチ: 画面右側（キャンバス上）のドラッグで視点
    this.onCanvasPointerDown = (ev) => {
      if (ev.pointerType !== 'touch' || this.modalOpen) return;
      if (this.lookPointerId !== null) return;
      this.lookPointerId = ev.pointerId;
      this.lastLook = { x: ev.clientX, y: ev.clientY };
      try {
        this.canvas.setPointerCapture(ev.pointerId);
      } catch {
        /* 取れない環境 */
      }
      ev.preventDefault();
    };
    this.onCanvasPointerMove = (ev) => {
      if (ev.pointerType !== 'touch' || ev.pointerId !== this.lookPointerId || !this.lastLook) return;
      const dx = ev.clientX - this.lastLook.x;
      const dy = ev.clientY - this.lastLook.y;
      this.lastLook = { x: ev.clientX, y: ev.clientY };
      this.lookYaw -= dx * 0.005;
      this.lookPitch -= dy * 0.004;
      this.lookPitch = Math.max(-1.15, Math.min(0.55, this.lookPitch));
    };
    this.onCanvasPointerUp = (ev) => {
      if (ev.pointerId === this.lookPointerId) {
        this.lookPointerId = null;
        this.lastLook = null;
      }
    };

    this.onContext = (ev) => ev.preventDefault();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    this.canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.addEventListener('pointermove', this.onCanvasPointerMove);
    this.canvas.addEventListener('pointerup', this.onCanvasPointerUp);
    this.canvas.addEventListener('pointercancel', this.onCanvasPointerUp);
    this.canvas.addEventListener('contextmenu', this.onContext);

    this.attachTouchControls();
    this.attachButtons();
  }

  attachTouchControls() {
    const joy = document.getElementById('joystick');
    const knob = document.getElementById('joystick-knob');
    if (!joy || !knob) return;
    const maxR = 44;
    const update = (ev) => {
      const rect = joy.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = (ev.clientX - cx) / maxR;
      let dy = (ev.clientY - cy) / maxR;
      const len = Math.hypot(dx, dy);
      if (len > 1) {
        dx /= len;
        dy /= len;
      }
      this.joystick.x = dx;
      this.joystick.y = dy;
      knob.style.transform = `translate(${dx * maxR}px, ${dy * maxR}px)`;
    };
    const reset = () => {
      this.joyPointerId = null;
      this.joystick.x = 0;
      this.joystick.y = 0;
      knob.style.transform = 'translate(0px, 0px)';
    };
    joy.addEventListener('pointerdown', (ev) => {
      if (this.modalOpen) return;
      this.joyPointerId = ev.pointerId;
      try {
        joy.setPointerCapture(ev.pointerId);
      } catch {
        /* 取れない環境 */
      }
      update(ev);
      ev.preventDefault();
    });
    joy.addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== this.joyPointerId) return;
      update(ev);
      ev.preventDefault();
    });
    joy.addEventListener('pointerup', (ev) => {
      if (ev.pointerId === this.joyPointerId) reset();
    });
    joy.addEventListener('pointercancel', (ev) => {
      if (ev.pointerId === this.joyPointerId) reset();
    });
  }

  attachButtons() {
    const bindPress = (id, fn) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('pointerdown', (ev) => {
        if (this.modalOpen) return;
        ev.preventDefault();
        fn();
      });
    };
    bindPress('btn-jump', () => {
      this.jumpQueued = true;
    });
    bindPress('btn-interact', () => {
      this.interactQueued = true;
    });
    bindPress('btn-view', () => {
      this.viewQueued = true;
    });
    bindPress('btn-warp', () => {
      this.warpQueued = true;
    });
    const runBtn = document.getElementById('btn-run');
    if (runBtn) {
      const on = (ev) => {
        ev.preventDefault();
        this.runTouch = true;
        runBtn.classList.add('active');
      };
      const off = () => {
        this.runTouch = false;
        runBtn.classList.remove('active');
      };
      runBtn.addEventListener('pointerdown', on);
      runBtn.addEventListener('pointerup', off);
      runBtn.addEventListener('pointercancel', off);
      runBtn.addEventListener('pointerleave', off);
    }
  }

  setModalOpen(open) {
    this.modalOpen = open;
    if (open) this.reset();
  }

  reset() {
    this.keys.clear();
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.jumpQueued = false;
    this.interactQueued = false;
    this.viewQueued = false;
    this.warpQueued = false;
    this.mouseDragging = false;
    this.lastMouse = null;
    this.runTouch = false;
    this.joystick.x = 0;
    this.joystick.y = 0;
    const knob = document.getElementById('joystick-knob');
    if (knob) knob.style.transform = 'translate(0px, 0px)';
  }

  /** 1フレーム分の入力を取り出し、使い切った一時フラグを戻す */
  frame(dt) {
    if (this.modalOpen) {
      return {
        forward: 0,
        strafe: 0,
        lookYaw: 0,
        lookPitch: 0,
        jump: false,
        run: false,
        interact: false,
        view: false,
        warp: false,
      };
    }
    const k = this.keys;
    let forward = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0);
    let strafe = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    forward += -this.joystick.y;
    strafe += this.joystick.x;
    const mag = Math.hypot(forward, strafe);
    if (mag > 1) {
      forward /= mag;
      strafe /= mag;
    }
    const arrowYaw = (k.has('ArrowLeft') ? 1 : 0) - (k.has('ArrowRight') ? 1 : 0);
    const arrowPitch = (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0);
    const out = {
      forward,
      strafe,
      lookYaw: this.lookYaw + arrowYaw * 1.9 * dt,
      lookPitch: this.lookPitch + arrowPitch * 1.3 * dt,
      jump: this.jumpQueued,
      run: k.has('ShiftLeft') || k.has('ShiftRight') || this.runTouch,
      interact: this.interactQueued,
      view: this.viewQueued,
      warp: this.warpQueued,
    };
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.jumpQueued = false;
    this.interactQueued = false;
    this.viewQueued = false;
    this.warpQueued = false;
    return out;
  }

  destroy() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.removeEventListener('pointermove', this.onCanvasPointerMove);
    this.canvas.removeEventListener('pointerup', this.onCanvasPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onCanvasPointerUp);
    this.canvas.removeEventListener('contextmenu', this.onContext);
  }
}

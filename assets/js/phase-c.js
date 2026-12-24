/*
 * KindMeet Phase C frontend: Web Push subscribe/preferences (Settings),
 * WebRTC voice/video calls between matched members, and the
 * verified-badge submission form.
 *
 * Honesty rules: push shows "not available yet" until the server
 * reports VAPID configured; a subscription is only claimed after the
 * browser subscribes AND the API stores it. Calls are peer-to-peer
 * WebRTC; signalling goes through the authenticated Socket.IO
 * connection and the server verifies the match on every event.
 */
(() => {
  'use strict';
  const page = document.body?.dataset.page || '';
  const esc = (v) => escapeHtml(v ?? '');
  const t = (key, fallback) => {
    const value = window.KINDMEET_I18N?.t(key);
    return value && value !== key ? value : fallback;
  };

  /* ---------------------------------------------------------------- */
  /* Web Push (Settings)                                               */
  /* ---------------------------------------------------------------- */
  const PUSH_LABELS = [
    ['matches', 'New matches'],
    ['messages', 'New messages'],
    ['likes', 'Likes and Super Likes'],
    ['gifts', 'Gifts'],
    ['referrals', 'Referral rewards'],
    ['subscriptionExpiry', 'Premium expiry reminders'],
  ];

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = window.atob(base64);
    return Uint8Array.from([...raw].map((char) => char.charCodeAt(0)));
  }

  async function renderPushSettings() {
    const host = document.getElementById('push-settings');
    if (!host || host.dataset.loading) return;
    host.dataset.loading = '1';
    try {
      if (!isSignedIn()) {
        host.innerHTML = `<p class="muted">${esc(t('push.signIn', 'Sign in to manage push notifications on this device.'))}</p>`;
        return;
      }
      let config;
      try {
        config = await api('/api/push/config');
      } catch (error) {
        host.innerHTML = `<p class="muted">${esc(messageFor(error))}</p>`;
        return;
      }
      if (!config.configured) {
        host.innerHTML = `<p class="muted" data-push-unavailable>${esc(t('push.unavailable', 'Push notifications are not available yet. Your matches, likes and messages still appear in KindMeet notifications.'))}</p>`;
        return;
      }
      const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
      if (!supported) {
        host.innerHTML = `<p class="muted">${esc(t('push.unsupported', 'This browser does not support push notifications.'))}</p>`;
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      const preferences = config.preferences || {};
      host.innerHTML = `
        <p class="muted">${existing
          ? esc(t('push.enabled', 'Push notifications are on for this device.'))
          : esc(t('push.off', 'Push notifications are off for this device.'))}</p>
        <div class="inline-actions">
          ${existing
            ? `<button class="btn btn-outline" type="button" data-push-unsubscribe>${esc(t('push.disable', 'Turn off push on this device'))}</button>`
            : `<button class="btn btn-primary" type="button" data-push-subscribe>${esc(t('push.enable', 'Enable push notifications'))}</button>`}
        </div>
        <fieldset class="push-preferences">
          <legend>${esc(t('push.categories', 'Notify me about'))}</legend>
          ${PUSH_LABELS.map(([key, label]) => `
            <label class="check-row"><input type="checkbox" data-push-pref="${key}" ${preferences[key] !== false ? 'checked' : ''}> ${esc(t(`push.category.${key}`, label))}</label>`).join('')}
        </fieldset>
        <div data-status class="notice" role="status"></div>`;
      const status = host.querySelector('[data-status]');
      host.querySelector('[data-push-subscribe]')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const permission = await Notification.requestPermission();
          if (permission !== 'granted') {
            status.textContent = t('push.permissionDenied', 'Notification permission was not granted, so push stays off.');
            status.className = 'notice error';
            button.disabled = false;
            return;
          }
          const subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(config.publicKey),
          });
          await api('/api/push/subscribe', {
            method: 'POST', body: JSON.stringify(subscription.toJSON()),
          });
          toast(t('push.enabledToast', 'Push notifications are on for this device.'), 'success');
          delete host.dataset.loading;
          renderPushSettings();
        } catch (error) {
          status.textContent = error?.status === 503
            ? t('push.unavailable', 'Push notifications are not available yet.')
            : messageFor(error);
          status.className = 'notice error';
          button.disabled = false;
        }
      });
      host.querySelector('[data-push-unsubscribe]')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const subscription = await registration.pushManager.getSubscription();
          if (subscription) {
            await api('/api/push/unsubscribe', {
              method: 'POST', body: JSON.stringify({ endpoint: subscription.endpoint }),
            }).catch(() => {});
            await subscription.unsubscribe();
          }
          toast(t('push.disabledToast', 'Push notifications are off for this device.'), 'success');
          delete host.dataset.loading;
          renderPushSettings();
        } catch (error) {
          status.textContent = messageFor(error);
          status.className = 'notice error';
          button.disabled = false;
        }
      });
      host.querySelectorAll('[data-push-pref]').forEach((input) => {
        input.addEventListener('change', async () => {
          try {
            await api('/api/push/preferences', {
              method: 'PUT',
              body: JSON.stringify({ [input.dataset.pushPref]: input.checked }),
            });
            status.textContent = t('push.saved', 'Notification preferences saved.');
            status.className = 'notice';
          } catch (error) {
            input.checked = !input.checked;
            status.textContent = messageFor(error);
            status.className = 'notice error';
          }
        });
      });
    } finally {
      delete host.dataset.loading;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Verified badge submission                                         */
  /* ---------------------------------------------------------------- */
  async function renderVerificationForm() {
    const host = document.getElementById('verification-request');
    if (!host || host.dataset.loading) return;
    host.dataset.loading = '1';
    try {
      if (!isSignedIn()) {
        host.innerHTML = `<p class="muted">${esc(t('verification.signIn', 'Sign in to request a verified badge.'))}</p>
          <div class="inline-actions"><a class="btn btn-primary" href="login.html?next=verification.html">${esc(t('nav.login', 'Log in'))}</a></div>`;
        return;
      }
      let stateResult;
      try {
        stateResult = await api('/api/verification/me');
      } catch (error) {
        host.innerHTML = `<p class="muted">${esc(messageFor(error))}</p>`;
        return;
      }
      if (stateResult.isVerified) {
        host.innerHTML = `<p>${icon('shield', 16)} <b>${esc(t('verification.verified', 'Your profile is verified.'))}</b>
          ${esc(t('verification.badgeShown', 'The verified badge is shown on your profile.'))}</p>`;
        return;
      }
      if (stateResult.request?.status === 'PENDING') {
        host.innerHTML = `<p class="muted" data-verification-pending>${esc(t('verification.pending', 'Your verification request is being reviewed. We will notify you when there is a decision.'))}</p>`;
        return;
      }
      const rejected = stateResult.request?.status === 'REJECTED';
      host.innerHTML = `
        ${rejected ? `<p class="notice error" role="status">${esc(t('verification.rejected', 'Your last verification request was not approved. You can submit a new one.'))}${stateResult.request.adminNote ? ` ${esc(stateResult.request.adminNote)}` : ''}</p>` : ''}
        <p class="muted">${esc(t('verification.intro', 'Share a link to an identity document (for example a photo of your ID hosted on a private link). Only the KindMeet review team can see it — it is never shown on your profile.'))}</p>
        <form id="verification-form">
          <label class="form-label" for="vf-document">${esc(t('verification.documentUrl', 'Document link (https)'))}</label>
          <input class="input" id="vf-document" name="documentUrl" type="url" required maxlength="2048" placeholder="https://…">
          <label class="form-label" for="vf-note">${esc(t('verification.note', 'Note for the review team (optional)'))}</label>
          <textarea class="input" id="vf-note" name="note" rows="3" maxlength="1000"></textarea>
          <button class="btn btn-primary" type="submit">${esc(t('verification.submit', 'Request verified badge'))}</button>
          <div data-status class="notice" role="status"></div>
        </form>`;
      host.querySelector('#verification-form')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector('button[type=submit]');
        const status = form.querySelector('[data-status]');
        button.disabled = true;
        try {
          await api('/api/verification', {
            method: 'POST',
            body: JSON.stringify({
              documentUrl: form.elements.documentUrl.value.trim(),
              note: form.elements.note.value.trim() || undefined,
            }),
          });
          toast(t('verification.submitted', 'Verification request submitted for review.'), 'success');
          delete host.dataset.loading;
          renderVerificationForm();
        } catch (error) {
          status.textContent = error?.message === 'VERIFICATION_PENDING'
            ? t('verification.pending', 'Your verification request is being reviewed.')
            : messageFor(error);
          status.className = 'notice error';
          button.disabled = false;
        }
      });
    } finally {
      delete host.dataset.loading;
    }
  }

  /* ---------------------------------------------------------------- */
  /* WebRTC voice/video calls (matched members only)                   */
  /* ---------------------------------------------------------------- */
  let callSocket = null;
  let callSocketPromise = null;
  let peerConnection = null;
  let localStream = null;
  let currentCall = null; // { peerId, peerName, kind, direction }
  let pendingIce = [];

  function loadSocketIoClient() {
    if (typeof window.io === 'function') return Promise.resolve(window.io);
    if (!callSocketPromise) {
      callSocketPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://cdn.socket.io/4.8.1/socket.io.min.js';
        const timer = setTimeout(() => reject(new Error('SOCKET_IO_TIMEOUT')), 10000);
        script.onload = () => { clearTimeout(timer); resolve(window.io); };
        script.onerror = () => { clearTimeout(timer); callSocketPromise = null; reject(new Error('SOCKET_IO_FAILED')); };
        document.head.appendChild(script);
      });
    }
    return callSocketPromise;
  }

  async function ensureCallSocket() {
    if (callSocket?.connected) return callSocket;
    if (!isSignedIn() || !connected()) return null;
    // Forces the refresh flow so state.accessToken is populated.
    await api('/api/calls/config').catch(() => null);
    if (!state.accessToken) return null;
    await loadSocketIoClient();
    if (callSocket) { callSocket.disconnect(); callSocket = null; }
    callSocket = window.io(API_BASE, {
      auth: { token: state.accessToken }, reconnectionAttempts: 3, timeout: 20000,
    });
    callSocket.on('call:offer', onIncomingOffer);
    callSocket.on('call:answer', async ({ sdp }) => {
      if (peerConnection && sdp) {
        await peerConnection.setRemoteDescription(new RTCSessionDescription(sdp)).catch(() => {});
        flushPendingIce();
        setCallStatus(t('call.connected', 'Connected'));
      }
    });
    callSocket.on('call:ice', async ({ candidate }) => {
      if (!candidate) return;
      if (peerConnection?.remoteDescription) {
        await peerConnection.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      } else {
        pendingIce.push(candidate);
      }
    });
    callSocket.on('call:end', () => endCall({ notifyPeer: false, message: t('call.ended', 'Call ended.') }));
    callSocket.on('call:reject', () => endCall({ notifyPeer: false, message: t('call.rejected', 'Call declined.') }));
    return callSocket;
  }

  function flushPendingIce() {
    const queued = pendingIce;
    pendingIce = [];
    queued.forEach((candidate) => {
      peerConnection?.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    });
  }

  function callModal() {
    let host = document.getElementById('km-call-root');
    if (!host) {
      host = document.createElement('div');
      host.id = 'km-call-root';
      document.body.appendChild(host);
    }
    return host;
  }

  function setCallStatus(text) {
    const el = document.querySelector('[data-call-status]');
    if (el) el.textContent = text;
  }

  function showCallUi({ title, status, incoming = false, kind = 'voice' }) {
    const host = callModal();
    host.innerHTML = `
      <div class="modal-backdrop"></div>
      <section class="modal-card km-call-card" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <h2>${esc(title)}</h2>
        <p class="muted" data-call-status role="status">${esc(status)}</p>
        <div class="km-call-videos" ${kind === 'video' ? '' : 'hidden'}>
          <video data-call-remote autoplay playsinline></video>
          <video data-call-local autoplay playsinline muted></video>
        </div>
        <div class="gate-actions">
          ${incoming ? `<button class="btn btn-primary" type="button" data-call-accept>${esc(t('call.accept', 'Accept'))}</button>
          <button class="btn btn-danger" type="button" data-call-reject>${esc(t('call.reject', 'Decline'))}</button>`
            : `<button class="btn btn-danger" type="button" data-call-end>${esc(t('call.end', 'End call'))}</button>`}
        </div>
      </section>`;
    host.hidden = false;
    host.querySelector('[data-call-end]')?.addEventListener('click', () => endCall({}));
    host.querySelector('[data-call-reject]')?.addEventListener('click', () => {
      if (currentCall) emitSignal('call:reject', { toUserId: currentCall.peerId });
      endCall({ notifyPeer: false });
    });
  }

  function emitSignal(event, payload) {
    return new Promise((resolve) => {
      if (!callSocket) return resolve({ ok: false, error: 'NOT_CONNECTED' });
      callSocket.emit(event, payload, (ack) => resolve(ack || { ok: false }));
      setTimeout(() => resolve({ ok: false, error: 'TIMEOUT' }), 10000);
    });
  }

  async function createPeerConnection(peerId, kind) {
    const { iceServers } = await api('/api/calls/config');
    peerConnection = new RTCPeerConnection({ iceServers });
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true, video: kind === 'video',
    });
    localStream.getTracks().forEach((track) => peerConnection.addTrack(track, localStream));
    const localVideo = document.querySelector('[data-call-local]');
    if (localVideo) localVideo.srcObject = localStream;
    peerConnection.ontrack = (event) => {
      const remoteVideo = document.querySelector('[data-call-remote]');
      if (remoteVideo && event.streams[0]) remoteVideo.srcObject = event.streams[0];
      setCallStatus(t('call.connected', 'Connected'));
    };
    peerConnection.onicecandidate = (event) => {
      if (event.candidate) {
        emitSignal('call:ice', { toUserId: peerId, candidate: event.candidate.toJSON() });
      }
    };
    peerConnection.onconnectionstatechange = () => {
      if (['failed', 'disconnected', 'closed'].includes(peerConnection?.connectionState)) {
        setCallStatus(t('call.connectionLost', 'Connection lost. You can end the call and try again.'));
      }
    };
    return peerConnection;
  }

  async function startCall({ toUserId, peerName = 'your match', kind = 'voice' }) {
    if (currentCall) { toast(t('call.busy', 'You are already in a call.'), 'info'); return; }
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      toast(t('call.unsupported', 'Calls are not supported in this browser.'), 'error');
      return;
    }
    const socket = await ensureCallSocket();
    if (!socket) { toast(t('call.unavailable', 'Calls are unavailable right now. Please try again.'), 'error'); return; }
    currentCall = { peerId: toUserId, peerName, kind, direction: 'outgoing' };
    showCallUi({
      title: peerName, kind,
      status: kind === 'video' ? t('call.callingVideo', 'Starting video call…') : t('call.callingVoice', 'Calling…'),
    });
    try {
      const pc = await createPeerConnection(toUserId, kind);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const ack = await emitSignal('call:offer', {
        toUserId, kind, sdp: { type: offer.type, sdp: offer.sdp },
      });
      if (!ack.ok) {
        endCall({
          notifyPeer: false,
          message: ack.error === 'NOT_MATCHED'
            ? t('call.matchedOnly', 'Calls are only available with your matches.')
            : t('call.unavailable', 'Calls are unavailable right now. Please try again.'),
        });
        return;
      }
      setCallStatus(t('call.ringing', 'Ringing…'));
    } catch (error) {
      endCall({
        notifyPeer: false,
        message: error?.name === 'NotAllowedError'
          ? t('call.permissionDenied', 'Microphone/camera permission was not granted, so the call was not started.')
          : t('call.unavailable', 'Calls are unavailable right now. Please try again.'),
      });
    }
  }

  async function onIncomingOffer({ fromUserId, sdp, kind = 'voice' }) {
    if (currentCall) {
      emitSignal('call:reject', { toUserId: fromUserId });
      return;
    }
    currentCall = { peerId: fromUserId, peerName: 'KindMeet member', kind, direction: 'incoming', offerSdp: sdp };
    showCallUi({
      title: kind === 'video' ? t('call.incomingVideo', 'Incoming video call') : t('call.incomingVoice', 'Incoming voice call'),
      status: t('call.incomingFrom', 'A match is calling you.'),
      incoming: true, kind,
    });
    document.querySelector('[data-call-accept]')?.addEventListener('click', async () => {
      const call = currentCall;
      if (!call) return;
      showCallUi({ title: call.peerName, kind: call.kind, status: t('call.connecting', 'Connecting…') });
      try {
        const pc = await createPeerConnection(call.peerId, call.kind);
        await pc.setRemoteDescription(new RTCSessionDescription(call.offerSdp));
        flushPendingIce();
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        const ack = await emitSignal('call:answer', {
          toUserId: call.peerId, sdp: { type: answer.type, sdp: answer.sdp },
        });
        if (!ack.ok) endCall({ notifyPeer: false, message: t('call.unavailable', 'Calls are unavailable right now.') });
      } catch (error) {
        emitSignal('call:reject', { toUserId: call.peerId });
        endCall({
          notifyPeer: false,
          message: error?.name === 'NotAllowedError'
            ? t('call.permissionDenied', 'Microphone/camera permission was not granted, so the call was not started.')
            : t('call.unavailable', 'Calls are unavailable right now.'),
        });
      }
    });
  }

  function endCall({ notifyPeer = true, message } = {}) {
    if (notifyPeer && currentCall) emitSignal('call:end', { toUserId: currentCall.peerId });
    currentCall = null;
    pendingIce = [];
    if (localStream) { localStream.getTracks().forEach((track) => track.stop()); localStream = null; }
    if (peerConnection) { peerConnection.close(); peerConnection = null; }
    const host = document.getElementById('km-call-root');
    if (host) { host.innerHTML = ''; host.hidden = true; }
    if (message) toast(message, 'info');
  }

  window.KindMeetCalls = { startCall, endCall };

  /* Chat header call buttons (peer id set by hydrateChatMeta). */
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-call-kind]');
    if (!button) return;
    const peerId = button.dataset.peerId;
    if (!peerId) { toast(t('call.loadingPeer', 'Still loading this conversation — try again in a moment.'), 'info'); return; }
    startCall({ toUserId: peerId, peerName: button.dataset.peerName || 'your match', kind: button.dataset.callKind });
  });

  function init() {
    if (page === 'settings') renderPushSettings();
    if (page === 'verification') renderVerificationForm();
    // Listen for incoming calls on any signed-in page.
    if (isSignedIn() && page !== 'admin') {
      ensureCallSocket().catch(() => {});
    }
  }
  window.addEventListener('kindmeet:rendered', init);
  init();
})();

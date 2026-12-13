// The Live playback meter has already seen the speech tail when it returns
// to listening. Allow a short pause between artist and title. A caption or a
// response.done event alone is not proof that the audio has finished.
export function roomIntro(hangUp: () => void) {
  let waiting = false;
  let spoke = false;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let limit: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    clearTimeout(quiet);
    clearTimeout(limit);
    waiting = false;
    spoke = false;
  }
  function finish() {
    if (!waiting) return;
    cancel();
    hangUp();
  }
  function request() {
    cancel();
    waiting = true;
    // A missing announcement (blocked audio, silent session) must never
    // leave an open room call while the guest waits for music.
    limit = setTimeout(finish, 7000);
  }
  function phase(value: string) {
    if (!waiting) return;
    if (value === "speaking") {
      clearTimeout(quiet);
      if (!spoke) {
        clearTimeout(limit);
        limit = setTimeout(finish, 16000);
      }
      spoke = true;
    } else if (value === "listening" && spoke) {
      clearTimeout(quiet);
      quiet = setTimeout(finish, 300);
    } else if (value === "thinking") {
      clearTimeout(quiet);
    }
  }
  return { request, phase, cancel };
}

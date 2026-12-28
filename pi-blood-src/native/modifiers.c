/* Whether Shift is held, for Apple Terminal, which does not report it with Return. */
#include <stdlib.h>

#ifdef __APPLE__
#include <dlfcn.h>
#include <stdint.h>

/* Linking CoreGraphics costs every start 2 ms, and only Apple Terminal needs it, so it is loaded on first use.
   0 is kCGEventSourceStateCombinedSessionState, 0x20000 is kCGEventFlagMaskShift. */
int pi_shift_down(void) {
    static uint64_t (*flags)(int32_t);
    if (!flags) {
        void *lib = dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", RTLD_LAZY);
        if (lib) flags = (uint64_t (*)(int32_t))dlsym(lib, "CGEventSourceFlagsState");
        if (!flags) return 0;
    }
    return (flags(0) & 0x20000) != 0;
}
#else
int pi_shift_down(void) { return 0; }
#endif

int pi_forget_resume_token(void) { return unsetenv("OSC7577_TOKEN"); }

#include <poll.h>
#include <signal.h>
#include <unistd.h>

/* A handler, not SIG_IGN: exec resets it, so the programs we start keep the default. */
static void broken_pipe(int sig) {
    (void)sig;
    struct pollfd out = {1, POLLOUT, 0};
    if (poll(&out, 1, 0) == 1 && (out.revents & (POLLERR | POLLHUP))) _exit(0);
}

/* A closed stdout ends with status 0; a child or socket that went away only fails the write. */
int pi_quiet_broken_pipe(void) { return signal(SIGPIPE, broken_pipe) == SIG_ERR; }

#include <errno.h>
#include <fcntl.h>

static int resized[2] = {-1, -1};

static void on_resize(int sig) {
    (void)sig;
    int was = errno;
    if (write(resized[1], "", 1) < 0) {}
    errno = was;
}

/* A descriptor that turns readable when the terminal changes its size, -1 without one. */
int pi_resize_fd(void) {
    if (resized[0] >= 0) return resized[0];
    if (pipe(resized)) return -1;
    for (int i = 0; i < 2; i++) {
        fcntl(resized[i], F_SETFL, O_NONBLOCK);
        fcntl(resized[i], F_SETFD, FD_CLOEXEC);
    }
    struct sigaction act = {0};
    act.sa_handler = on_resize;
    act.sa_flags = SA_RESTART;
    sigaction(SIGWINCH, &act, 0);
    return resized[0];
}

/* Reads away the resizes told so far. */
int pi_resize_seen(void) {
    char some[64];
    while (read(resized[0], some, sizeof some) > 0) {}
    return 0;
}

#include <termios.h>

/* What was typed before the program took the terminal over, at most `room` bytes. Taking it over drops unread input. */
int pi_typed_ahead(unsigned char *out, long room) {
    struct termios was, now;
    if (tcgetattr(0, &was)) return 0;
    now = was;
    now.c_lflag &= ~(tcflag_t)(ICANON | ECHO);
    now.c_cc[VMIN] = 0;
    now.c_cc[VTIME] = 0;
    if (tcsetattr(0, TCSANOW, &now)) return 0;
    long n = read(0, out, (size_t)room);
    tcsetattr(0, TCSANOW, &was);
    return n > 0 ? (int)n : 0;
}

#include <errno.h>
#include <sys/wait.h>

/* For the test: a forked child writes to a pipe nobody reads, as its stdout or beside it. Returns how it ended. */
int pi_test_broken_pipe(int as_stdout) {
    int fd[2], status = -1;
    if (pipe(fd)) return -1;
    close(fd[0]);
    pid_t child = fork();
    if (child == 0) {
        if (as_stdout) dup2(fd[1], 1);
        long n = write(as_stdout ? 1 : fd[1], "x", 1);
        _exit(n < 0 && errno == EPIPE ? 7 : 8);
    }
    close(fd[1]);
    if (child < 0 || waitpid(child, &status, 0) != child) return -1;
    return WIFEXITED(status) ? WEXITSTATUS(status) : -1;
}

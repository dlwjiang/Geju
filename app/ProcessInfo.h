#pragma once
#include <libproc.h>
#include <sys/proc_info.h>
#include <sys/stat.h>
#include <arpa/inet.h>
#include <unistd.h>

// Query only our own processes on the pane's controlling TTY. Never read argv,
// environment strings, browser state, or the command contents of any process.
typedef struct {
    pid_t parent, group, foreground;
    uint32_t tty;
    uint64_t birth;
} GejuPeer;

static inline GejuPeer geju_peer(pid_t pid) {
    struct proc_bsdinfo b = {0};
    if (pid <= 1 || proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &b, sizeof b) != sizeof b ||
        b.pbi_uid != geteuid() || (b.pbi_flags & PROC_FLAG_INEXIT)) return (GejuPeer){0};
    return (GejuPeer){(pid_t)b.pbi_ppid, (pid_t)b.pbi_pgid, (pid_t)b.e_tpgid, b.e_tdev,
        b.pbi_start_tvsec * 1000000ULL + b.pbi_start_tvusec};
}
static inline uint32_t geju_tty(const char *path) {
    struct stat st;
    if (lstat(path, &st) != 0 || !S_ISCHR(st.st_mode) || st.st_uid != geteuid()) return UINT32_MAX;
    return (uint32_t)st.st_rdev;
}
// tcgetpgrp returns a process group. Its original leader may already
// have exited while another member still owns the terminal.
static inline pid_t geju_job_member(uint32_t device, pid_t group) {
    if (group <= 1 || !device || device == UINT32_MAX) return 0;
    GejuPeer leader = geju_peer(group);
    if (leader.birth && leader.tty==device && leader.group==group && leader.foreground==group) return group;
    pid_t pids[128];
    int count = proc_listpids(PROC_TTY_ONLY, device, pids, sizeof pids) / (int)sizeof(pid_t);
    for (int i = 0; i<count && i<128; i++) {
        GejuPeer peer=geju_peer(pids[i]);
        if (peer.birth && peer.tty==device && peer.group==group && peer.foreground==group) return pids[i];
    }
    return 0;
}

static inline int geju_ports(uint32_t dev, int32_t *results, int count) {
    if (dev == UINT32_MAX || dev == 0) return 0;
    pid_t pids[128];
    int np = proc_listpids(PROC_TTY_ONLY, dev, pids, sizeof pids) / (int)sizeof(pid_t);
    int n = 0;
    for (int i=0; i<np && i<128 && n<count; i++) {
        GejuPeer peer = geju_peer(pids[i]);
        if (!peer.birth || peer.tty != dev) continue;
        struct proc_fdinfo fds[1024];
        int nf = proc_pidinfo(pids[i], PROC_PIDLISTFDS, 0, fds, sizeof fds) / (int)sizeof(*fds);
        for (int j=0; j<nf && j<1024 && n<count; j++) {
            if (fds[j].proc_fdtype != PROX_FDTYPE_SOCKET) continue;
            struct socket_fdinfo s = {0};
            if (proc_pidfdinfo(pids[i], fds[j].proc_fd, PROC_PIDFDSOCKETINFO, &s, sizeof s) != sizeof s ||
                s.psi.soi_kind != SOCKINFO_TCP || s.psi.soi_proto.pri_tcp.tcpsi_state != TSI_S_LISTEN) continue;
            int port = ntohs((uint16_t)s.psi.soi_proto.pri_tcp.tcpsi_ini.insi_lport);
            if (port > 0 && geju_peer(pids[i]).birth == peer.birth) results[n++] = port;
        }
    }
    return n;
}

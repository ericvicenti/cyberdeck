#!/bin/bash
# Stand-in for ssh in the service-control tests: records argv and the script it was handed,
# answers state checks with "active" and everything else with a canned log line.
# SSH_STUB_DOWN="a,b" makes those aliases unreachable (exit 255, like a connect timeout).
# SSH_STUB_HOSTKEY="a" answers like a running machine whose host key is not known here.
for a in "$@"; do case ",${SSH_STUB_DOWN:-}," in *",$a,"*) exit 255 ;; esac; done
for a in "$@"; do case ",${SSH_STUB_HOSTKEY:-}," in *",$a,"*) echo "Host key verification failed." >&2; exit 255 ;; esac; done
script=$(cat)
printf '%s\n--\n%s\n==\n' "$*" "$script" >> "${SSH_STUB_LOG:-/dev/null}"
case "$script" in
  *is-active*|*"State.Status"*) echo active ;;
  *"df -Pk"*) printf '%s\n' 'Filesystem 1024-blocks Used Available Capacity Mounted on' \
      '/dev/sda1 50331648 48234496 2097152 96% /' 'tmpfs 1000 0 1000 0% /run' \
      '/dev/loop3 1000 1000 0 100% /snap/core/1' '/dev/sdb 262144000 94371840 167772160 36% /var/lib/docker' ;;
  *"du -xk"*) printf '%s\n' '52428800 /' '41943040 /var' '36700160 /var/lib' '5242880 /home' '4194304 /home/eric' '1024 /etc' ;;
  *) echo "stub log line from $5" ;;
esac

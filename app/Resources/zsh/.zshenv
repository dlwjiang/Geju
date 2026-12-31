# Loaded only in a geju-created interactive shell. Forward the normal startup files.
# Ghostty may use a non-interactive zsh to exec the requested shell.
# Preserve the launch request until the interactive instance takes ownership.
[[ -o interactive ]] || return 0
typeset -g _geju_requested_agent=${GEJU_START_AGENT:-}
typeset -g _geju_requested_resume=${GEJU_START_RESUME:-}
typeset -g _geju_requested_command=${GEJU_START_COMMAND:-}
typeset -g _geju_restore_scrollback=${GEJU_RESTORE_SCROLLBACK:-}
unset GEJU_START_AGENT GEJU_START_RESUME GEJU_START_COMMAND GEJU_RESTORE_SCROLLBACK
typeset -g _geju_rc_dir=$ZDOTDIR
typeset -g _geju_original_rc=${GEJU_ORIGINAL_ZDOTDIR:-$HOME}
unset GEJU_ORIGINAL_ZDOTDIR
if [[ $_geju_original_rc != $_geju_rc_dir ]]; then
  if [[ $_geju_original_rc == $HOME ]]; then unset ZDOTDIR; else export ZDOTDIR=$_geju_original_rc; fi
  [[ -r "$_geju_original_rc/.zshenv" ]] && builtin source "$_geju_original_rc/.zshenv"
  _geju_original_rc=${ZDOTDIR:-$HOME}
fi
export ZDOTDIR=$_geju_rc_dir

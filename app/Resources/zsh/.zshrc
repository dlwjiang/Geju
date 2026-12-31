# Loaded only in a geju-created interactive shell. Forward the normal startup files.
if [[ $_geju_original_rc != $_geju_rc_dir ]]; then
  if [[ -z ${HISTFILE:-} || $HISTFILE == "$_geju_rc_dir/.zsh_history" ]]; then
    HISTFILE="$_geju_original_rc/.zsh_history"
  fi
  if [[ $_geju_original_rc == $HOME ]]; then unset ZDOTDIR; else export ZDOTDIR=$_geju_original_rc; fi
  [[ -r "$_geju_original_rc/.zshrc" ]] && builtin source "$_geju_original_rc/.zshrc"
  _geju_original_rc=${ZDOTDIR:-$HOME}
fi
if [[ $_geju_original_rc == $HOME ]]; then unset ZDOTDIR; else export ZDOTDIR=$_geju_original_rc; fi
unset _geju_original_rc _geju_rc_dir
[[ -o interactive && -x "$GEJU_BIN" && -n "$GEJU_CAP" ]] || return 0
if [[ -n ${_geju_restore_scrollback:-} ]]; then
  _geju_sb_dir=$_geju_restore_scrollback
  unset _geju_restore_scrollback
  if [[ -n ${GEJU_SURFACE:-} ]] && "$GEJU_BIN" _restore-scrollback "$_geju_sb_dir" "$GEJU_SURFACE" 2>/dev/null; then
    printf '\033[0;2m─── restored scrollback ───\033[0m\n'
  fi
  unset _geju_sb_dir
fi
typeset -g _geju_last_directory=''
typeset -gi _geju_refresh=1
typeset -gU path
path=("${GEJU_BIN:h}" $path)
_geju_prompt() {
  emulate -L zsh
  if (( _geju_refresh )) || [[ $PWD != $_geju_last_directory ]]; then
    _geju_refresh=0
    _geju_last_directory=$PWD
    "$GEJU_BIN" prompt </dev/null >/dev/null 2>&1
  fi
  if [[ -n ${_geju_requested_agent:-} ]]; then
    local agent=$_geju_requested_agent resume=$_geju_requested_resume
    unset _geju_requested_agent _geju_requested_resume _geju_requested_command
    if [[ -n $resume && $resume != -* && $resume != *[^[:alnum:]_-]* ]]; then
      case $agent in
        agy) "$GEJU_BIN" run agy --conversation "$resume" ;;
        claude) "$GEJU_BIN" run claude --resume "$resume" ;;
        codex) "$GEJU_BIN" run codex resume "$resume" ;;
        gemini) "$GEJU_BIN" run gemini --resume "$resume" ;;
      esac
    else
      "$GEJU_BIN" run "$agent"
    fi
    "$GEJU_BIN" prompt </dev/null >/dev/null 2>&1
  elif [[ -n ${_geju_requested_command:-} ]]; then
    local cmd=$_geju_requested_command
    unset _geju_requested_command
    eval "$cmd"
    "$GEJU_BIN" prompt </dev/null >/dev/null 2>&1
  fi
  return 0
}
autoload -Uz add-zsh-hook
add-zsh-hook precmd _geju_prompt
if [[ ${GEJU_WRAPPERS_DISABLED:-0} != 1 ]]; then
  # Respect aliases and functions, including user-defined launch workflows.
  for _geju_name in agy claude codex gemini; do
    if (( ! $+aliases[$_geju_name] && ! $+functions[$_geju_name] )); then
      functions[$_geju_name]='_geju_refresh=1; "$GEJU_BIN" run '${_geju_name}' "$@"'
    fi
  done
  unset _geju_name
fi

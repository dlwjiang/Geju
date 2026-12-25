# Loaded only in a geju-created interactive shell. Forward the normal startup files.
[[ -o interactive ]] || return 0
if [[ $_geju_original_rc != $_geju_rc_dir ]]; then
  if [[ $_geju_original_rc == $HOME ]]; then unset ZDOTDIR; else export ZDOTDIR=$_geju_original_rc; fi
  [[ -r "$_geju_original_rc/.zprofile" ]] && builtin source "$_geju_original_rc/.zprofile"
  _geju_original_rc=${ZDOTDIR:-$HOME}
fi
export ZDOTDIR=$_geju_rc_dir

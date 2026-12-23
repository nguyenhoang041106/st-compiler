export const HELP = `
<h3>What a program looks like</h3>
<p><code>PROGRAM name VAR x : INT; END_VAR x := x + 1; END_PROGRAM</code>. The program runs once every 10&nbsp;ms of machine time, and its variables keep their values between scans.</p>
<h3>Wiring to the machine</h3>
<p><code>sensor AT %IX0.0 : BOOL;</code> ties a variable to an address. <code>%I</code> is read from the machine, <code>%Q</code> is sent to it. <code>X</code> is a bit, <code>B W D L</code> are 1, 2, 4 and 8 bytes.</p>
<h3>Types</h3>
<p><code>BOOL SINT INT DINT LINT USINT UINT UDINT ULINT BYTE WORD DWORD LWORD REAL LREAL TIME</code>, <code>ARRAY[1..10] OF INT</code>, <code>STRUCT</code> and enumerations.</p>
<h3>Statements</h3>
<p><code>:=</code> assigns. <code>IF … ELSIF … ELSE … END_IF</code>, <code>CASE … OF</code>, <code>FOR … TO … BY … DO</code>, <code>WHILE</code>, <code>REPEAT … UNTIL</code>, <code>EXIT</code>, <code>CONTINUE</code>, <code>RETURN</code>.</p>
<h3>Operators, tightest first</h3>
<p><code>( )</code>, <code>-</code> and <code>NOT</code>, <code>**</code>, <code>* / MOD</code>, <code>+ -</code>, <code>&lt; &gt; &lt;= &gt;=</code>, <code>= &lt;&gt;</code>, <code>AND &amp;</code>, <code>XOR</code>, <code>OR</code>. <code>AND_THEN</code> and <code>OR_ELSE</code> skip the right side when the left one decides.</p>
<h3>Standard blocks</h3>
<p><code>TON TOF TP</code> timers, <code>R_TRIG F_TRIG</code> edges, <code>SR RS</code> latches, <code>CTU CTD CTUD</code> counters.</p>
<h3>Not supported</h3>
<p>Strings, dates, pointers, methods, and the other IEC languages.</p>
<h3>Keys</h3>
<ul>
<li>F8 or Ctrl+Enter: run or pause</li>
<li>F9: breakpoint on this line (or click a line number)</li>
<li>F10 step over, F11 step into, Shift+F11 step out</li>
<li>Esc then Tab: leave the editor</li>
</ul>`;

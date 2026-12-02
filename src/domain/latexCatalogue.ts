/**
 * The commands and environments the editor suggests (design: VS Code / LaTeX Workshop-style
 * completion). One curated list: LaTeX core, amsmath/amssymb, graphicx, hyperref,
 * natbib/biblatex and common math symbols. It isn't driven by \usepackage (out of scope).
 */

/** What a suggestion is; the popup shows a small icon per kind. */
export type CompletionKind = "command" | "math" | "symbol" | "environment" | "label" | "citation" | "file" | "macro";

export type CatalogueCommand = {
  /** Without the backslash: `frac`. */
  name: string;
  /** Required arguments as placeholders: `{num}{den}`; empty for none. */
  args: string;
  /** A few words for the popup. For symbols, the glyph and its name. */
  detail: string;
  kind: CompletionKind;
};

export type CatalogueEnvironment = {
  name: string;
  detail: string;
  /**
   * The body between \begin{name} and \end{name}, as snippet lines with `${field}` stops
   * (CodeMirror's snippet syntax; a leading tab is one indent). Also anything that follows
   * \begin{name} on its line, before the first newline: `[${htbp}]`.
   */
  template?: { after?: string; body: string[] };
};

/** `name|args|detail` rows, one per line, grouped by kind. */
function rows(kind: CompletionKind, table: string): CatalogueCommand[] {
  return table
    .trim()
    .split("\n")
    .map((line) => {
      const [name, args, detail] = line.trim().split("|");
      return { name, args: args ?? "", detail: detail ?? "", kind };
    });
}

const STRUCTURE = rows(
  "command",
  `
documentclass|{class}|Set the document class
usepackage|{package}|Load a package
begin|{env}|Begin a new environment
end|{env}|End the current environment
part|{title}|Start a part
chapter|{title}|Start a chapter
chapter*|{title}|Start an unnumbered chapter
section|{title}|Start a section
section*|{title}|Start an unnumbered section
subsection|{title}|Start a subsection
subsection*|{title}|Start an unnumbered subsection
subsubsection|{title}|Start a subsubsection
subsubsection*|{title}|Start an unnumbered subsubsection
paragraph|{title}|Start a run-in paragraph heading
subparagraph|{title}|Start a run-in subparagraph heading
appendix||Start the appendices
title|{title}|Set the document title
author|{name}|Set the author
date|{date}|Set the date
maketitle||Typeset the title block
tableofcontents||Insert the table of contents
listoffigures||Insert the list of figures
listoftables||Insert the list of tables
frontmatter||Start the front matter
mainmatter||Start the main matter
backmatter||Start the back matter
input|{file}|Insert a file's contents
include|{file}|Include a file on a new page
includeonly|{files}|Only include these files
label|{key}|Name this place for \\ref
ref|{key}|Number of a label
eqref|{key}|Equation number in parentheses
pageref|{key}|Page of a label
cref|{key}|Reference with its type (cleveref)
Cref|{key}|Capitalised reference with its type (cleveref)
autoref|{key}|Reference with its type (hyperref)
nameref|{key}|Title of a labelled section
footnote|{text}|Add a footnote
footnotemark||Footnote mark only
footnotetext|{text}|Footnote text only
caption|{text}|Caption a figure or table
centering||Centre the following content
item||A list item
newpage||Start a new page
clearpage||Flush floats and start a new page
cleardoublepage||Start a new right-hand page
pagebreak||Break the page here
linebreak||Break the line here
newline||Start a new line
noindent||No indent for this paragraph
indent||Indent this paragraph
hspace|{length}|Horizontal space
vspace|{length}|Vertical space
hfill||Fill horizontal space
vfill||Fill vertical space
smallskip||Small vertical space
medskip||Medium vertical space
bigskip||Big vertical space
quad||Space of 1em
qquad||Space of 2em
newcommand|{\\cmd}{definition}|Define a new command
renewcommand|{\\cmd}{definition}|Redefine a command
providecommand|{\\cmd}{definition}|Define a command if it isn't defined
newenvironment|{name}{before}{after}|Define a new environment
renewenvironment|{name}{before}{after}|Redefine an environment
DeclareMathOperator|{\\op}{text}|Define a math operator
setlength|{\\length}{value}|Set a length
addtolength|{\\length}{value}|Add to a length
setcounter|{counter}{value}|Set a counter
addtocounter|{counter}{value}|Add to a counter
pagestyle|{style}|Set the page style
thispagestyle|{style}|Page style for this page
pagenumbering|{style}|Page number style
bibliography|{file}|Use a BibTeX database
bibliographystyle|{style}|Set the BibTeX style
addbibresource|{file.bib}|Add a biblatex database
printbibliography||Print the bibliography (biblatex)
cite|{key}|Cite a reference
citep|{key}|Parenthetical citation (natbib)
citet|{key}|Textual citation (natbib)
citeauthor|{key}|Author of a reference
citeyear|{key}|Year of a reference
parencite|{key}|Parenthetical citation (biblatex)
textcite|{key}|Textual citation (biblatex)
autocite|{key}|Citation in the style's default form
footcite|{key}|Citation in a footnote
nocite|{key}|Add to the bibliography without citing
includegraphics|{file}|Insert an image (graphicx)
url|{url}|A URL (hyperref)
href|{url}{text}|A link with its own text (hyperref)
hypersetup|{options}|Configure hyperref
today||Today's date
LaTeX||The LaTeX logo
TeX||The TeX logo
ldots||Ellipsis …
dots||Ellipsis …
`,
);

const TEXT = rows(
  "command",
  `
textbf|{text}|Bold text
textit|{text}|Italic text
emph|{text}|Emphasised text
underline|{text}|Underlined text
texttt|{text}|Monospace text
textsc|{text}|Small capitals
textsf|{text}|Sans-serif text
textrm|{text}|Roman text
textsl|{text}|Slanted text
textup|{text}|Upright text
textmd|{text}|Medium-weight text
textnormal|{text}|Text in the default font
textsuperscript|{text}|Superscript text
textsubscript|{text}|Subscript text
textcolor|{color}{text}|Coloured text (xcolor)
colorbox|{color}{text}|Text on a coloured box (xcolor)
mbox|{text}|Text that doesn't break
fbox|{text}|Text in a frame
makebox|{text}|A box of a given width
parbox|{width}{text}|A paragraph box
raisebox|{lift}{text}|Raise or lower text
bfseries||Switch to bold
itshape||Switch to italic
ttfamily||Switch to monospace
scshape||Switch to small capitals
sffamily||Switch to sans-serif
rmfamily||Switch to roman
normalfont||Switch to the default font
tiny||Tiny font size
scriptsize||Script font size
footnotesize||Footnote font size
small||Small font size
normalsize||Normal font size
large||Large font size
Large||Larger font size
LARGE||Even larger font size
huge||Huge font size
Huge||Largest font size
`,
);

const MATH = rows(
  "math",
  `
frac|{num}{den}|Fraction
dfrac|{num}{den}|Display-style fraction
tfrac|{num}{den}|Text-style fraction
sqrt|{x}|Square root
binom|{n}{k}|Binomial coefficient
text|{text}|Text inside math
mathrm|{x}|Roman (upright) math
mathbf|{x}|Bold math
mathit|{x}|Italic math
mathsf|{x}|Sans-serif math
mathtt|{x}|Monospace math
mathcal|{X}|Calligraphic letters
mathbb|{X}|Blackboard bold (amssymb)
mathfrak|{X}|Fraktur letters (amssymb)
boldsymbol|{x}|Bold symbol (amsmath)
operatorname|{name}|Upright operator name
hat|{x}|Hat accent
widehat|{x}|Wide hat accent
bar|{x}|Bar accent
overline|{x}|Line over
underline|{x}|Line under
tilde|{x}|Tilde accent
widetilde|{x}|Wide tilde accent
vec|{x}|Vector arrow
dot|{x}|Dot accent
ddot|{x}|Double-dot accent
overbrace|{x}|Brace over
underbrace|{x}|Brace under
overset|{over}{x}|Put a symbol over
underset|{under}{x}|Put a symbol under
stackrel|{over}{x}|Stack a symbol over
left||Left delimiter that grows
right||Right delimiter that grows
big||Big delimiter
Big||Bigger delimiter
bigg||Even bigger delimiter
Bigg||Biggest delimiter
sum||Sum ∑
prod||Product ∏
coprod||Coproduct ∐
int||Integral ∫
iint||Double integral ∬
iiint||Triple integral ∭
oint||Contour integral ∮
lim||Limit
limsup||Limit superior
liminf||Limit inferior
sup||Supremum
inf||Infimum
max||Maximum
min||Minimum
arg||Argument
det||Determinant
exp||Exponential
log||Logarithm
ln||Natural logarithm
sin||Sine
cos||Cosine
tan||Tangent
arcsin||Arcsine
arccos||Arccosine
arctan||Arctangent
sinh||Hyperbolic sine
cosh||Hyperbolic cosine
tanh||Hyperbolic tangent
gcd||Greatest common divisor
deg||Degree
dim||Dimension
ker||Kernel
Pr||Probability
mod||Modulo, spaced
bmod||Binary modulo
pmod|{m}|Modulo in parentheses
partial||Partial derivative ∂
nabla||Nabla ∇
infty||Infinity ∞
cdot||Centred dot ⋅
cdots||Centred dots ⋯
vdots||Vertical dots ⋮
ddots||Diagonal dots ⋱
times||Times ×
div||Divide ÷
pm||Plus-minus ±
mp||Minus-plus ∓
leq||Less or equal ≤
geq||Greater or equal ≥
neq||Not equal ≠
approx||Approximately ≈
equiv||Equivalent ≡
sim||Similar ∼
simeq||Similar or equal ≃
cong||Congruent ≅
propto||Proportional ∝
ll||Much less ≪
gg||Much greater ≫
in||Element of ∈
notin||Not an element of ∉
ni||Contains ∋
subset||Subset ⊂
subseteq||Subset or equal ⊆
supset||Superset ⊃
supseteq||Superset or equal ⊇
cup||Union ∪
cap||Intersection ∩
bigcup||Big union ⋃
bigcap||Big intersection ⋂
setminus||Set minus ∖
emptyset||Empty set ∅
varnothing||Empty set ∅ (amssymb)
forall||For all ∀
exists||There exists ∃
nexists||There is no ∄
neg||Not ¬
land||And ∧
lor||Or ∨
wedge||Wedge ∧
vee||Vee ∨
oplus||Direct sum ⊕
otimes||Tensor product ⊗
circ||Composition ∘
to||Arrow →
mapsto||Maps to ↦
rightarrow||Right arrow →
leftarrow||Left arrow ←
leftrightarrow||Double-headed arrow ↔
Rightarrow||Implies ⇒
Leftarrow||Implied by ⇐
Leftrightarrow||If and only if ⇔
implies||Implies ⟹
iff||If and only if ⟺
uparrow||Up arrow ↑
downarrow||Down arrow ↓
perp||Perpendicular ⊥
parallel||Parallel ∥
mid||Divides ∣
angle||Angle ∠
prime||Prime ′
ell||Script l ℓ
hbar||Reduced Planck constant ℏ
Re||Real part ℜ
Im||Imaginary part ℑ
aleph||Aleph ℵ
langle||Left angle bracket ⟨
rangle||Right angle bracket ⟩
lfloor||Left floor ⌊
rfloor||Right floor ⌋
lceil||Left ceiling ⌈
rceil||Right ceiling ⌉
lVert||Left norm ‖
rVert||Right norm ‖
dagger||Dagger †
star||Star ⋆
ast||Asterisk ∗
bullet||Bullet •
checkmark||Check mark ✓ (amssymb)
tag|{label}|Custom equation tag
notag||No number for this line
nonumber||No number for this line
intertext|{text}|Text between aligned lines
displaystyle||Display-size math
`,
);

const GREEK = rows(
  "symbol",
  `
alpha||α alpha
beta||β beta
gamma||γ gamma
delta||δ delta
epsilon||ϵ epsilon
varepsilon||ε epsilon (variant)
zeta||ζ zeta
eta||η eta
theta||θ theta
vartheta||ϑ theta (variant)
iota||ι iota
kappa||κ kappa
lambda||λ lambda
mu||μ mu
nu||ν nu
xi||ξ xi
pi||π pi
varpi||ϖ pi (variant)
rho||ρ rho
varrho||ϱ rho (variant)
sigma||σ sigma
varsigma||ς sigma (final)
tau||τ tau
upsilon||υ upsilon
phi||ϕ phi
varphi||φ phi (variant)
chi||χ chi
psi||ψ psi
omega||ω omega
Gamma||Γ Gamma
Delta||Δ Delta
Theta||Θ Theta
Lambda||Λ Lambda
Xi||Ξ Xi
Pi||Π Pi
Sigma||Σ Sigma
Upsilon||Υ Upsilon
Phi||Φ Phi
Psi||Ψ Psi
Omega||Ω Omega
`,
);

export const CATALOGUE_COMMANDS: readonly CatalogueCommand[] = [...STRUCTURE, ...TEXT, ...MATH, ...GREEK];

/** Environments; the common floats and math ones come with a full template. */
export const CATALOGUE_ENVIRONMENTS: readonly CatalogueEnvironment[] = [
  { name: "document", detail: "The document body" },
  { name: "abstract", detail: "The abstract" },
  {
    name: "figure",
    detail: "A floating figure",
    template: {
      after: "[${htbp}]",
      body: [
        "\t\\centering",
        "\t\\includegraphics[width=${0.8}\\linewidth]{${file}}",
        "\t\\caption{${caption}}",
        "\t\\label{fig:${label}}",
      ],
    },
  },
  {
    name: "table",
    detail: "A floating table",
    template: {
      after: "[${htbp}]",
      body: [
        "\t\\centering",
        "\t\\caption{${caption}}",
        "\t\\label{tab:${label}}",
        "\t\\begin{tabular}{${lll}}",
        "\t\t${} \\\\",
        "\t\\end{tabular}",
      ],
    },
  },
  {
    name: "equation",
    detail: "A numbered equation",
    template: { body: ["\t${}", "\t\\label{eq:${label}}"] },
  },
  { name: "equation*", detail: "An unnumbered equation" },
  {
    name: "align",
    detail: "Aligned equations (amsmath)",
    template: { body: ["\t${lhs} &= ${rhs} \\\\", "\t\\label{eq:${label}}"] },
  },
  { name: "align*", detail: "Aligned equations, unnumbered" },
  { name: "gather", detail: "Centred equations (amsmath)" },
  { name: "gather*", detail: "Centred equations, unnumbered" },
  { name: "multline", detail: "One equation over several lines" },
  { name: "split", detail: "Split one equation (amsmath)" },
  { name: "cases", detail: "Cases with a brace" },
  { name: "matrix", detail: "Matrix without delimiters" },
  { name: "pmatrix", detail: "Matrix in parentheses" },
  { name: "bmatrix", detail: "Matrix in brackets" },
  { name: "vmatrix", detail: "Determinant bars" },
  { name: "itemize", detail: "A bulleted list", template: { body: ["\t\\item ${}"] } },
  { name: "enumerate", detail: "A numbered list", template: { body: ["\t\\item ${}"] } },
  { name: "description", detail: "A list of terms", template: { body: ["\t\\item[${term}] ${}"] } },
  { name: "tabular", detail: "A table's rows and columns", template: { after: "{${lll}}", body: ["\t${} \\\\"] } },
  { name: "tabular*", detail: "A table of a given width" },
  { name: "center", detail: "Centred content" },
  { name: "flushleft", detail: "Left-aligned content" },
  { name: "flushright", detail: "Right-aligned content" },
  { name: "quote", detail: "A short quotation" },
  { name: "quotation", detail: "A longer quotation" },
  { name: "verbatim", detail: "Text printed as typed" },
  { name: "minipage", detail: "A box of text", template: { after: "{${width}}", body: ["\t${}"] } },
  { name: "theorem", detail: "A theorem (amsthm)" },
  { name: "lemma", detail: "A lemma (amsthm)" },
  { name: "proof", detail: "A proof (amsthm)" },
  { name: "definition", detail: "A definition (amsthm)" },
  { name: "remark", detail: "A remark (amsthm)" },
  { name: "thebibliography", detail: "A hand-written bibliography" },
  { name: "titlepage", detail: "A title page" },
  { name: "frame", detail: "A Beamer slide", template: { body: ["\t\\frametitle{${title}}", "\t${}"] } },
];

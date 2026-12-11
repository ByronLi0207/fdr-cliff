# The false-discovery cliff

## Abstract

An independent Benjamini–Hochberg screen can have the same false discovery rate across two designs that send very different lists to review. Once any signal arrives in the later of two adjacent bands, the entire rejection-count law follows the later-band design. We derive the resulting mixture and check the joint law with two rational factorizations. We quantify how smooth alternatives change the band contrast and how shared batch noise changes review capacity while preserving the single-screen law.

## Screen and review quantities

Let $m=m_0+s$ be fixed, with $m_0$ true nulls and $s$ alternatives. Null $p$-values are independent $\operatorname{Unif}(0,1)$, and all $p$-values are independent except where a pathwise statement explicitly allows arbitrary dependence among band assignments. For target $0<q<1$, the step-up thresholds are $t_j=qj/m$ for $j=1,\ldots,m$, with $t_0=0$. Write $C_j=\#\{i:p_i\le t_j\}$ and define

$$
R=\max\left(\{j\in\{1,\ldots,m\}:C_j\ge j\}\cup\{0\}\right).
$$

If $R>0$, then $C_R=R$. If $C_R>R$, the nondecreasing counts would also give a crossing at a greater rank, contrary to maximality. Thus $V=\#\{\text{true null }i:p_i\le t_R\}$ is the count of false rejections, and $R-V$ is the count of true discoveries.

Define the false discovery proportion $\operatorname{FDP}=V/(R\vee1)$. Three quantities describe the queue of screens with discoveries.

$$
\begin{aligned}
P_{\mathrm{list}}&=\Pr(R>0),&
P_{\mathrm{true}}&=\Pr(R>V),&
P_{\mathrm{false}}&=\Pr(R=V>0).
\end{aligned}
$$

The two kinds of nonempty lists partition the queue, so $P_{\mathrm{list}}=P_{\mathrm{true}}+P_{\mathrm{false}}$. The chance a reported list is entirely false equals $P_{\mathrm{false}}/P_{\mathrm{list}}$. The average false share of such a list is $\operatorname{pFDR}=E[V/R\mid R>0]$. The two conditional quantities differ whenever partially false lists have positive probability. Averaging over empty lists as well gives $\operatorname{FDR}=E[\operatorname{FDP}]=P_{\mathrm{list}}\operatorname{pFDR}$. The conditional quantities are undefined if $P_{\mathrm{list}}=0$. [A Direct Approach to False Discovery Rates](https://genomics.princeton.edu/storeylab/papers/directfdr.pdf)

For a true null $i$, let $R_i^0$ be the BH rejection count after replacing $p_i$ by zero and keeping all other $p$-values fixed. If $i$ is rejected in the original screen, this replacement preserves the largest crossing because $p_i$ was already counted at every threshold $t_j$ for $j\ge R$. Conversely, if $p_i\le t_{R_i^0}$, that crossing persists in the original screen, and monotonicity gives $R=R_i^0$. The count $R_i^0$ depends only on the remaining vector. Since $p_i$ is uniform and independent of that vector, including the alternatives,

$$
\operatorname{FDR}
=\sum_{i\text{ null}}E\!\left[\frac{\mathbf 1\{p_i\le qR_i^0/m\}}{R_i^0}\right]
=q\,m_0/m.
$$

This is the standard independent-null BH equality. Moving the alternatives at fixed $m,m_0,q$ changes the queue while holding this mean fixed. [The Control of the False Discovery Rate in Multiple Testing under Dependency, Theorem 5.1](https://doi.org/10.1214/aos/1013699998)

## Joint distribution of rejections

Group the $p$-values by their CDF, keeping the null group distinct. Use $n_g$ for the size of group $g$ and $F_g$ for its CDF. Only $F_g(t_j)$ at the BH thresholds matters. The active group counts at $t_m$ are independent binomials, $A_g(m)\sim\operatorname{Bin}(n_g,F_g(t_m))$. Traverse $j=m,m-1,\ldots,1$.

- If $\sum_g A_g(j)\ge j$, absorb the state's mass into the joint cell $(R,V)=(j,A_0(j))$. Every greater rank has already been tested on this path, so the crossing is maximal.
- Otherwise thin each active count independently. Given $A_g(j)$, the count at $t_{j-1}$ has distribution $\operatorname{Bin}(A_g(j),F_g(t_{j-1})/F_g(t_j))$. A group with $F_g(t_j)=0$ has zero active count on every positive-mass path and stays at zero. A surviving path with no positive-rank crossing contributes to $(0,0)$.

To justify the transition, first condition on the identities of the observations below $t_j$. The higher-threshold history says nothing about the positions of those observations inside $[0,t_j]$. They remain independent draws from their CDFs truncated there. Within identical groups the binomial thinning probabilities depend on the active counts alone. Marginalizing over identities gives the displayed transition.

The engine sums nonnegative joint masses for the review components, including rare true discoveries, and reports floating-point results. The number of possible count states is bounded by $\prod_g(n_g+1)$, which motivates grouping identical alternatives and limiting the interface to small screens. Thinning can only reduce the total count, so after processing rank $j+1$ each group transform can skip source states with total count above $j$. The implementation applies one group at a time along count-state strides, accumulating each surviving destination directly. Direct sums avoid recovering rare probabilities from differences of large, almost equal totals.

The browser represents each positive transition or state mass as a binary64 mantissa and a separate base-two scale. It adds the contributions to each cell and forms conditional ratios before converting the output to binary64. Thus a conditional mean can remain defined when its positive conditioning probability rounds to zero. A joint cell may be omitted if its absolute mass rounds to zero. The summary keeps natural log values for the list, true-discovery, and false-only probabilities to distinguish such events from events of zero mass. The ascending diagnostic also uses scaled transition masses.

Both Gaussian and split-band calculations carry lower and upper CDF values. Calling `.slice()` on the full grid retains both tails. To serialize a grid for reuse with `bhLaw`, request `{paired: true}` when calling `gaussianCdf` or `splitBandCdf`. The resulting `{lower, upper, scale}` stores both tails in units of the common scale. Gaussian grids also carry the target and, where needed, log tail values for positive masses below that scale. The Gaussian implementation uses `Number.MAX_VALUE / 257` in place of any larger log-tail magnitude to keep those values finite through the supported count recursion. Its normal quantile evaluates the smaller tail of the exact decimal threshold before rounding. A CDF copied as ordinary numbers retains the information in those numbers. For example, once its lower-tail value has rounded to one, the upper-tail value distinguishes a small positive tail from zero. [Extreme-tail checks](../validation/results.md#exact-and-numerical-checks)

For BH applied directly to raw p-values, the browser and simulator construct every cutoff from the target's shortest round-trip decimal representation. They compare against the rounded cutoff first. At a floating-point tie, they compare the p-value's shortest round-trip decimal with the exact rational cutoff to preserve inclusivity. The selected input indices encode that comparison. The `bhCutoffs` grid stores the largest numeric p-value admitted at each rank and gives the same convention when tabulating an alternative distribution with numeric atoms. Continuous CDFs use the mathematical thresholds. The analytic law for a uniform null uses the rank ratio $j/(j+1)$ when thinning, avoiding a ratio of separately rounded thresholds at tiny targets. The alternative grid's first entry can include a point mass at zero. The target travels with a Gaussian grid since changing $q$ changes the evaluation thresholds.

The original ascending first-crossing calculation remains a separate check for deterministic bands. At rank $j$, a surviving path with $c$ nulls below $t_{j-1}$ acquires $\operatorname{Bin}(m_0-c,(t_j-t_{j-1})/(1-t_{j-1}))$ new nulls. Add the deterministic number of signals whose bands have entered, and absorb on any crossing. This computes $P_{\mathrm{list}}$. A path's first crossing in this ascending scan can differ from its terminal rejection rank.

### Independent reference

The validation starts from a different partition. For a candidate terminal rank $r$ and counts $a_g$ below $t_r$ with $\sum_g a_g=r$, choose those identities and require their observations to fall below $t_r$. For the remaining counts $c_g=n_g-a_g$, let $S(\boldsymbol c)$ be the unnormalized probability that all those observations exceed $t_r$ and that no later rank crosses. The cell contribution is

$$
S(\boldsymbol c)\prod_g{n_g\choose a_g}F_g(t_r)^{a_g},
\qquad r=m-\sum_g c_g.
$$

For $r=0$, the same contribution uses $a_g=0$ in every group, with a zero exponent giving one. Summing the contributions for $a_0=v$ gives the joint mass at $(r,v)$. To obtain $S$, partition the event that all $\boldsymbol c$ observations exceed $t_r$ by the last later crossing. With componentwise $\boldsymbol d\le\boldsymbol c$ and $\boldsymbol d\ne\boldsymbol c$, write $j=m-\sum_g d_g$. The resulting recurrence is

$$
S(\boldsymbol c)=\prod_g(1-F_g(t_r))^{c_g}
-\sum_{\substack{\boldsymbol d\le\boldsymbol c\\\boldsymbol d\ne\boldsymbol c}}
S(\boldsymbol d)\prod_g{c_g\choose d_g}
\left(F_g(t_j)-F_g(t_r)\right)^{c_g-d_g}.
$$

At a crossing $j$ in this partition, exactly $\sum_g(c_g-d_g)=j-r$ of the remaining observations lie in $(t_r,t_j]$, since additional observations there would imply a later crossing. The others contribute the factor $S(\boldsymbol d)$. Exact rational arithmetic is available for the band models. This implements the terminal-rank factorization underlying published exact joint laws. See [Exact Calculations of Average Power](https://pmc.ncbi.nlm.nih.gov/articles/PMC3020656/) and the [fixed-configuration joint law, Theorem 3](https://www3.stat.sinica.edu.tw/statistica/oldpdf/A24n11.pdf#page=15).

In the fixed configuration with a single alternative CDF $F$, the terminal product for $(R,V)=(r,v)$ becomes ${m_0\choose v}{s\choose r-v}t_r^vF(t_r)^{r-v}$. The suffix is the probability that the reflected remaining p-values obey the order-statistic bounds $1-t_m,\ldots,1-t_{r+1}$. This gives the step-up case of Equation 5.6 and Theorem 3, with suffix probability one for $r=m$. The grouped implementation uses the same partition with a product over the separate CDFs. The adjacent-band identity below comes from coupling the terminal crossing under two alternative assignments. It applies to the entire joint law that this factorization computes. [Fixed-configuration joint law](https://www3.stat.sinica.edu.tw/statistica/oldpdf/A24n11.pdf#page=15)

### Nonnegative suffix calculation

An independent check obtains $S$ by allocating observations to intervals from the upper end. Set $t_{m+1}=1$ and let $\Delta_{g,h}=\Pr(t_{m-h+1}<p_g\le t_{m-h+2})$ for $h=1,\ldots,m$. For any fixed labeled set with group counts $\boldsymbol a$, let $D_h(\boldsymbol a)$ be the probability that all its observations lie in the first $h$ of these reverse intervals and at least $j$ lie in the first $j$ for every $j\le h$. Start at $D_0(\boldsymbol 0)=1$, set $D_0=0$ elsewhere, and set $D_h(\boldsymbol a)=0$ for $\sum_g a_g<h$. The other entries satisfy

$$
D_h(\boldsymbol a)=\sum_{\boldsymbol k\le\boldsymbol a}
D_{h-1}(\boldsymbol k)\prod_g {a_g\choose k_g}\Delta_{g,h}^{a_g-k_g}.
$$

The condition at reverse step $j$ means at least $j$ observations exceed $t_{m-j+1}$. For $d=m-r>0$ remaining observations, these constraints clear all later BH ranks, and the last one places every remaining observation above $t_{r+1}$. Thus $S(\boldsymbol c)=D_d(\boldsymbol c)$ when $\sum_g c_g=d$. This is a reverse-interval version of Noé's nonnegative recurrence. The two terminal-rank implementations agree exactly in the checked rational cases. See the [Noé recurrence, §3.3](https://arxiv.org/html/1812.09063v1#S3.SS3) and the [exact cross-checks](../validation/test_nonnegative_reference.py).

## Threshold bands and review probability

Let every alternative lie in band $b$, the interval $(t_{b-1},t_b]$, and write $L_b$ for the resulting law of $(R,V)$. Which $p$-value a signal draws inside its band has no effect on $L_b$. To include the signals, the screen must cross at a rank at least $b$. At $b=s+1$, any nonempty list contains the signals. A crossing at rank $j\le s$ would already include at least one null below $t_j$, and the $s$ signals then force a crossing at $s+1$. At $b=s+2$, a single null below $t_1$ can open an entirely false list. A crossing that includes the signals needs at least two nulls.

The middle band has a useful closed-form check. For $b=s+1$, reporting is equivalent to some null order statistic satisfying $U_{(k)}\le q(s+k)/m$. Set $a=sq/m$. For no report, all nulls must exceed $a$. Conditional on that event, rescale them to independent uniforms on $(0,1)$ and apply the independent Simes identity with target $m_0q/[m(1-a)]$. Multiplying the conditional probability by $(1-a)^{m_0}$ yields

$$
\Pr(R>0)=1-(1-q)(1-sq/m)^{m_0-1}.
$$

[Multiple Hypotheses Testing and Expected Number of Type I Errors, Lemmas 3.2 and 4.2](https://doi.org/10.1214/aos/1015362191)

### Joint law for adjacent bands

Fix two adjacent bands $b$ and $b+1$. If all $s$ alternatives are in $b$, BH has the earlier-band outcome. If at least one alternative is in $b+1$, consider the same null $p$-values and move every alternative into $b+1$. Only the count at rank $b$ can change. Before moving, a crossing there requires at least $b-e$ nulls at $t_b$, where $e\le s-1$ is the number of early signals. At $b+1$ all $s$ signals enter and all those nulls remain, yielding at least $b-e+s\ge b+1$ active observations. Hence a crossing at $b$ could never determine the largest crossing. The terminal rank and the false count are unchanged by the move.

If band assignments are independent of the null $p$-values, let $\omega$ be the probability that every signal is early. Then the entire joint law satisfies

$$
L_{\mathrm{split}}=\omega L_b+(1-\omega)L_{b+1}.
$$

For independent assignments with early probabilities $\pi_1,\ldots,\pi_s$, $\omega=\prod_i\pi_i$. With a common probability $\pi$, $\omega=\pi^s$. These weights apply to joint masses and unconditional probabilities. For a conditional metric, combine the unconditional numerator and denominator before taking their ratio. In particular, writing $P_b=\Pr_{L_b}(R>0)$, the earlier-band design weakly increases the list probability under the same null draws. At fixed $q$, pFDR is therefore nonincreasing in the all-early probability, with

$$
\operatorname{pFDR}(\omega)
=\frac{q\,m_0/m}{P_{b+1}+\omega(P_b-P_{b+1})}
$$

wherever the denominator is positive. This relation also explains why changing each signal's early probability near zero has little effect when several signals must all be early.

![Positive false discovery rate for signals spread over bands 4–5 and 5–6 as the earlier-band probability varies.](figures/split-sensitivity.png)

<sub>pFDR evaluated from the adjacent-band mixture formula. Markers show the settings checked by the rational joint law. [Validation data](../validation/key-results.json)</sub>

### Smooth alternatives near a band boundary

For the comparison centered in band $b$, let every signal have score $Z\sim N(\mu_b,\sigma^2)$ with $\mu_b=-\Phi^{-1}[(t_{b-1}+t_b)/2]$, independently of other scores and null p-values. The p-value $1-\Phi(Z)$ has the band's midpoint as its median. Its grid CDF is $F_b(t)=\Phi((\Phi^{-1}(t)+\mu_b)/\sigma)$. When $\sigma>0$, the pFDR curve as a function of the center is continuous because the joint masses are polynomials in these CDF values and $\Pr(R>0)\ge q m_0/m>0$.

Let $\theta_b=F_b(t_b)-F_b(t_{b-1})$ and couple the smooth and band models using identical nulls. If all signals land in band $b$, every rank sees the same signal counts in the two models. The joint laws thus differ in total variation by at most $1-\theta_b^s$. In particular, if $P_{b,\sigma}$ and $P_b$ are their list probabilities,

$$
\left|\operatorname{pFDR}_{b,\sigma}-\operatorname{pFDR}_b\right|
\le \frac{(q m_0/m)(1-\theta_b^s)}{P_{b,\sigma}P_b}.
$$

This recovers the sharp band contrast as $\sigma$ tends to zero. With a common $\sigma$, the total variation distance for one signal between the two Gaussian score centers is $2\Phi(|\mu_b-\mu_{b+1}|/(2\sigma))-1$. The joint distance is at most $s$ times this distance by coupling the signals separately. Thus the contrast also vanishes as $\sigma$ grows. The centers in the computed example are 0.0921 standard-error units apart. The gap is 52.79 percentage points at SD 0.025 and 0.37 points at unit SD. In a standard one-sided experiment with $Z\mid\delta\sim N(\delta,1)$, a fixed effect already gives unit sampling SD. Independent variation in $\delta$ adds to that variance. The narrower cases quantify concentration around the cutoff on the score scale. [Continuous alternatives and band mass](../validation/results.md#continuous-alternatives-centered-in-adjacent-bands)

### Conditional simulation for late bands

If all $s$ alternatives are in band $b$, reporting any one requires $R\ge b$. At least $b-s$ nulls must then be below $t_R\le q$. Let $A=\{\#\{i\text{ null}:p_i\le q\}\ge b-s\}$. Its probability is a binomial tail, and $P_{\mathrm{true}}=\Pr(A)\Pr(R>V\mid A)$. The conditional simulator draws the low-null count from the truncated binomial, generates uniform nulls below or above $q$ according to that count, and applies BH to the raw p-values. It multiplies the conditional hit rate and its Monte Carlo error by $\Pr(A)$. This independently targets the late-band signal-inclusion event. [Band-12 conditional simulation](../validation/results.md#conditional-simulation-of-the-band-12-tail)

### Small targets

Fix $m,s,b$ with $1\le s<m$ and move the signal bands with $q$. For $b\le s$, the signals alone cross and $P_{\mathrm{list}}=1$. For $b=s+1$, exactly one sufficiently small null opens a list if its $p$-value is at most $t_{s+1}$. For $b\ge s+2$, one low null can open a list only at $t_1$. The probability that two or more nulls are below $q$ is $O(q^2)$ at fixed $m_0$. Therefore

$$
P_{\mathrm{list}}=
\begin{cases}
1 & b\le s,\\
(m_0/m)(s+1)q+O(q^2) & b=s+1,\\
(m_0/m)q+O(q^2) & b\ge s+2.
\end{cases}
$$

Dividing the fixed-denominator FDR identity by these probabilities gives respective limits $0$, $1/(s+1)$ and $1$ for pFDR. Splitting the boundary pair $b=s+1$ and $b+1=s+2$ instead gives

$$
\lim_{q\downarrow0}\operatorname{pFDR}
=\frac{1}{1+s\omega}.
$$

More generally, let $N_a(j)$ count alternatives that have entered by rank $j$ and let $A=\{\exists j\le s:N_a(j)\ge j\}$ for any fixed distribution of band indices. On $A^c$, the largest rank that a single low null could unlock is

$$
J=\max\{1\le j\le s+1:N_a(j)\ge j-1\}.
$$

With the other nulls above $q$, that one null opens a list exactly when it falls below $t_J$. This gives $P_{\mathrm{list}}=\Pr(A)+(m_0/m)q\,E[J\mathbf1_{A^c}]+O(q^2)$. A positive $\Pr(A)$ gives pFDR tending to zero. Otherwise the limit is $1/E[J]$. This expansion describes fixed band assignments as the bands scale with $q$. The large-number-of-tests criticality phenomenon concerns a different asymptotic regime. [On the Performance of FDR Control](https://arxiv.org/abs/0710.3287)

## Fixed effects and interpretation

For the independent Gaussian benchmark, use one-sided $p=1-\Phi(Z)$ with independent $Z\sim N(\delta,1)$. Its alternative CDF is $F_\delta(t)=\Phi(\Phi^{-1}(t)+\delta)$. Each nonzero $\delta$ stays fixed as $q$ changes. This model can have simultaneous effects from a changing review probability and changing FDR because $q\,m_0/m$ changes with $q$. The band and fixed-effect scenarios and their absolute and conditional probabilities are reported in the [validation evidence](../validation/README.md).

The Python reference computes threshold probabilities as rationals before taking the normal quantile. For a subnormal threshold it solves for the quantile using the logarithm of the rational threshold and the Gaussian tail expansion. This keeps the first mathematical cutoff positive even when rounding that cutoff to binary64 would give zero. A zero shift at unit scale gives the exact uniform CDF.

At fixed $m$ with at least one positive effect $\delta$, the Gaussian model also has a different small-$q$ behavior. For $z=\Phi^{-1}(1-t)$, the shifted tail satisfies

$$
\frac{F_\delta(t)}{t}
=\frac{\int_z^\infty e^{\delta u-\delta^2/2}\phi(u)\,du}{\int_z^\infty\phi(u)\,du}
\ge e^{\delta z-\delta^2/2}\longrightarrow\infty
\quad\text{as }t\downarrow0.
$$

A signal below the first cutoff guarantees a list, so $P_{\mathrm{list}}\ge F_\delta(q/m)$. The FDR identity then gives $\operatorname{pFDR}\le (m_0/m)q/F_\delta(q/m)\to0$. This limit holds for the fixed Gaussian effects used in the benchmark.

The project computes design-level operating characteristics given known truth labels and modeled null and alternative distributions. The synthetic benchmark represents standardized, independent tests. Applied screens can have shared observations, dependent statistics, estimated effects, and decisions that depend on effect size or consequence. A calibrated per-list assessment for any such screen needs its own model and validation.

The qvalue package estimates error-rate quantities from observed test results. [qvalue](https://github.com/StoreyLab/qvalue)

## Fixed-target and dependence sensitivity

The fixed-target calculation holds the BH target and null configuration constant while replacing the alternative CDFs by continuous Gaussian profiles. The two profiles $(2,2,2)$ and $(1,2,3)$ have the same mean shift. Their differing probabilities of a nonempty list illustrate how effect heterogeneity can change the conditional false discovery rate while the independent-null FDR equality continues to hold. [Exact fixed-target comparison](../validation/results.md#gaussian-effect-sensitivity-at-a-fixed-target)

To isolate one source of dependence, simulate

$$
Z_i=\delta_i+\sqrt{\rho}\,W+\sqrt{1-\rho}\,\varepsilon_i,
\qquad p_i=1-\Phi(Z_i),
$$

with $W,\varepsilon_1,\ldots,\varepsilon_m$ mutually independent standard normal variables. Every score retains unit marginal variance, distinct scores have correlation $\rho$, and null $p$-values remain marginally uniform. Conditional on $W=w$, all $p$-values are independent with threshold CDF

$$
G_{\delta,w}(t)=\Phi\!\left(\frac{\Phi^{-1}(t)+\delta+\sqrt{\rho}\,w}{\sqrt{1-\rho}}\right).
$$

Use this CDF for every group, including the nulls, in the conditional joint-law calculation. Integrating the conditional masses against $\phi(w)$ yields the marginal joint law. FDR is the integral of the conditional FDR, and pFDR is this integral divided by the integrated list probability. This conditioning argument also appears for the random-configuration model in Roquain and Villers. Here the truth labels are fixed before conditioning. At positive correlation the conditional null CDF varies with $w$, so the independent-null equality requires a separate check on the unconditional model. [Equicorrelated Gaussian conditioning, §3.2](https://arxiv.org/pdf/1002.2845#page=11)

The main grid compares two nested composite Simpson grids on $[-8,8]$, with spacings $1/8$ and $1/16$. When conditional threshold transitions are narrow relative to the starting grid, the integrator instead splits Gauss–Legendre panels around the transitions and checks both joint-cell refinement and total mass. For a single null, the exact uniform marginal also checks the integrated report probability. The omitted standard normal mass at the default domain is below $1.25\times10^{-15}$, which bounds the truncation error for each unconditional event probability. The zero-correlation result is also compared against the independent rational law. [Integration diagnostics](../validation/results.md#shared-factor-dependence-and-review-capacity)

The simulation applies BH directly to raw $p$-values. At both targets it uses the same screen and records the two list indicators. With targets $q_1<q_2$ the indicators are nested. The paired increase $D=\mathbf1\{R(q_2)>0\}-\mathbf1\{R(q_1)>0\}$ is itself a Bernoulli variable and its sample standard deviation divided by the square root of the number of screens gives the paired Monte Carlo standard error.

### Capacity under a shared batch factor

Index screens by $a=1,\ldots,N$. Let $B$ be a common standard normal batch factor and $W_a$ independent standard normal screen factors. With independent standard normal residuals $\varepsilon_{ai}$, use

$$
Z_{ai}=\delta_i+\sqrt{h}\,B+\sqrt{\rho-h}\,W_a+\sqrt{1-\rho}\,\varepsilon_{ai},
\qquad 0\le h\le\rho\le1.
$$

For fixed $\rho$, within-screen score correlation is still $\rho$ and cross-screen score correlation is $h$. Let $p_h(b)=\Pr(R_a>0\mid B=b)$. At $\rho>0$ this is the average of the single-screen conditional list probability with its factor distributed as $N(\sqrt{h/\rho}\,b,1-h/\rho)$. At $h=\rho$ the conditional factor equals $b$. Given $B=b$, the batch list count is $\operatorname{Bin}(N,p_h(b))$. Its overload probability at capacity $K$ is

$$
\int_{-\infty}^{\infty}\Pr\{\operatorname{Bin}(N,p_h(b))>K\}\,\phi(b)\,db.
$$

The mean remains $N\bar p$ where $\bar p=E[p_h(B)]$. Variance is $N\bar p(1-\bar p)+N(N-1)\operatorname{Var}[p_h(B)]$. This explains why the same single-screen law can imply different capacity. At within-screen correlation 0.50 and a 5% target, the synthetic comparison holds the mean fixed at 595.9 lists per 1,000 screens. The required capacity for 5% overload rises from 621 with fresh screen factors to 747 at cross-screen score correlation 0.05. With a fully shared factor, the risk of exceeding 600 slots reaches 53.01%. These are model-based probabilities for the specified effects and batch design. [Batch-dependence table and refinement](../validation/results.md#dependence-across-screens-in-a-batch)

Randomize the sharing regime once per batch. Let the cross-screen factor correlation be $H=\rho$ with probability $w$ and $H=0$ otherwise. Each screen still has the same marginal law and the unconditional cross-screen score correlation is $w\rho$. The overload probability is the corresponding weighted average of the two regime-specific tails. In the example, using full sharing in 10% of batches gives the same cross-screen correlation 0.05 as constant sharing, and overload at 600 slots falls from 49.12% to 39.80%. The tail depends on the full batch law. [Batch mixture calculation](../validation/results.md#batch-dependence-with-the-same-pairwise-correlation)

The capacity boundary uses a strict overload event $L>K$ and accepts a capacity when its overload probability is at most the risk target. Composite Gauss–Legendre panels with direct conditional binomial tails verify both the selected integer and its predecessor, using the same single-screen conditional law as the Simpson implementation. At 746 slots, decreasing the assumed cross-screen score correlation from 0.0500 to 0.0499 moves the overload estimate from 5.0074% to 4.9893%. The sensitivity calculation holds the screen distribution fixed. Empirical calibration would fit parameters to historical batches, propagate uncertainty at the batch level, and compare predicted overload with observed exceedances on held-out batches. [Independent tails and correlation sensitivity](../validation/results.md#independent-capacity-tail-check-and-parameter-sensitivity)

When $h$ approaches $\rho$, the conditional screen factor becomes concentrated. Integrating over a standard normal residual after substituting the conditional mean and scale resolves that narrow density. A single-test screen can integrate both its screen factor and its test residual directly. Its report probability given $B=b$ is $\Phi((\Phi^{-1}(q)+\delta+\sqrt h\,b)/\sqrt{1-h})$ for $h<1$. At $h=1$, the score is deterministic given $B$. The batch integrator splits panels at narrow transitions and checks tail refinement, single-screen marginals, probability mass, and stability of the selected capacity before returning. For a positive risk bound it also checks that numerical uncertainty and omitted Gaussian mass leave the capacity decision resolved. At zero tolerated risk it uses the support. With a positive target and a finite Gaussian score model, all screens can report in the same batch, so the capacity is $N$ even if the probability of that event underflows.

For fully shared scores within a screen ($\rho=1$), order the shifts as $\delta_{(1)}\ge\cdots\ge\delta_{(m)}$. Writing $X$ for the common score noise, a list appears exactly when $X\ge-\max_j\{\Phi^{-1}(t_j)+\delta_{(j)}\}$. With all shifts zero, this event has probability $q$. If $h=1$ as well, all screens return a list together or all are empty, so for $0\le K<N$ the overload probability is exactly $q$. For independent all-null tests and independent screens, the Simes identity gives the same exact single-screen list probability and the batch count is binomial. Both cases allow equality with the risk target without quadrature.

A separate simulation draws $B$, $W_a$ and the test residuals for every synthetic batch and applies BH to the raw sorted scores. The simulation checks the integrated risk without using the conditional count recurrence. Its batch-level Monte Carlo error supports comparison of risk levels. The numerical bracket remains the evidence for decisions separated by a single slot near the target risk. [Raw batch simulation](../validation/results.md#raw-batch-simulation)

### Review items and time

List capacity counts $\sum_a\mathbf 1\{R_a>0\}$. An item budget concerns $\sum_a R_a$, which retains list sizes. In the independent band example, the expected number of items in a nonempty list is $E[R]/\Pr(R>0)$. It changes from 4.14 in band 4 to 2.49 in band 5. Expected item totals per 1,000 screens change from 670.4 to 138.6. A time budget could model work per screen as $c_0\mathbf 1\{R>0\}+c_1R$ for a list setup time $c_0$ and per-item time $c_1$. Empirical estimates would require review-time data and a model for their variation. [Item workload results](../validation/results.md#items-flagged-for-review)

# Desempenho: o que mudou, por quê e o que custou

Branch `perf/em-fft-sor`, dezembro de 2026.

## Como abrir

    node serve.js        # depois: http://localhost:8123

Abrir o `index.html` direto funciona, mas sem threads: o navegador bloqueia memória compartilhada em `file://`.

`?n=` escolhe a grade: padrão 400, mínimo 100, **máximo 600** (`?n=1000` vira 600).

## Técnicas e o preço de cada uma

| Técnica | Em português | Ganha | Custa |
|---|---|---|---|
| Blocos que dormem (*sleeping chunks*) | Quadrado 16×16 de ar parado é pulado | Área vazia fica barata | Diferenças muito pequenas de calor e vento são ignoradas ali. Não ajuda com a tela toda agitada |
| Threads (*multithreading*) | Até 4 núcleos dividem ar, calor, pressão e elétrica | Mais velocidade, mesmo resultado nas cenas comparadas | Mais CPU e bateria (inferido). Precisa de servidor. Código mais difícil de mexer |
| *Multigrid* | Voltagem resolvida do borrão ao detalhe | Tela grande converge rápido | Para quando está "bom o bastante": resultado aproximado |
| Elétrica menos frequente | Em cena calma, roda a cada 4 passos | Menos conta | Reação elétrica atrasa até 4 passos (~33 ms a 120 passos/s) |
| Pressão alternada | Passo sim, passo não em cena agitada | Metade do custo | Pressão até 1 passo atrasada. Com peças, telecinese ou massas, roda sempre |
| Grade magnética grossa | Célula magnética de 8×8 acima de n=256 | Ímãs mais leves | Menos detalhe: pico no circuit 0,48 T em 400, contra 0,86 T em 200 |
| Densidade e fervura | Conta feita uma vez, ou pulada quando não muda nada | Líquidos mais leves | Só um pouco de memória; resultado idêntico nas cenas comparadas |
| Grade padrão 400 | 4× mais células que 200 | Mais espaço | Mais lento que 200. Cenas ocupam só o meio do chão. Cena salva em 200 só abre com `?n=200` |

## Medido

App real em 400², antes (`37d3150`) e depois (`a8a0b3f`), 3 rodadas alternadas de 3 s. Mediana em passos/s:

| Cena | Antes | Depois | Ganho |
|---|---|---|---|
| blast | 35 | 95 | 2,7× |
| tesla | 20 | 41 | 2,1× |
| fire | 35 | 58 | 1,7× |
| storm | 27 | 33 | 1,2× |

60 passos/s = velocidade ×1; o padrão ×2 pede 120. O ganho é na velocidade da simulação: a tela já ficava perto de 60 fps com o worker. As outras 16 cenas não têm essa comparação.

## Comparação com Noita

Detalhes de Noita são de memória (palestra dos criadores), não conferidos.

- **Igual:** os dois dividem o mundo em pedaços e pulam os parados (Noita usa 64×64), e os dois usam vários núcleos.
- **Diferente:** Noita move as partículas em vários núcleos; aqui o movimento usa um só.
- **Por que Noita é mais leve:** é C++ e cada pixel segue regras simples. Aqui há temperatura, pressão, ar, eletricidade e magnetismo, e mexer num fio muda a voltagem da tela toda.

## Pendências

- Storm, nukeImp e teslacoil ainda ficam bem abaixo de 60 passos/s em 400.
- Nenhum raio caiu na cena storm durante os testes, nem em 200. Não se sabe se já era assim.
- Dividir o movimento entre núcleos é o próximo passo mais parecido com Noita.

## Corrigido depois

- Ar duplicado no topo com grade acima de 512: o mapa célula → ar usava números de 16 bits (até 65.535) e "dava a volta". Já existia na `main`.

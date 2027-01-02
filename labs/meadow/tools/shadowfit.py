import numpy as np
from scipy.optimize import least_squares
from scipy.ndimage import gaussian_filter as G
g=np.arange(-6,6.01,.2); X,Y=np.meshgrid(g,g)
ker=lambda P:sum(w*np.clip(1-abs(X-x),0,1)*np.clip(1-abs(Y-y),0,1) for x,y,w in P)
a=1.5
P=[(0,0,.2)]+[(x*a,y*a,.1) for x,y in((1,.4),(-.4,1),(-1,-.4),(.4,-1))]+[(x*a*1.3,y*a*1.3,.1) for x,y in((1,1),(-1,1),(1,-1),(-1,-1))]
T=ker(P); B=lambda K:np.r_[G(K,5).ravel(),.35*K.ravel()]; t=B(T)
for n in (4,5,6):
    best=None
    for s in range(10):
        r=np.random.default_rng(s); k0=np.r_[r.uniform(-1.8,1.8,2*n),np.full(n,1/n)]
        def un(k): q=k.reshape(3,n).copy(); q[2]=abs(q[2])/abs(q[2]).sum(); return q.T
        q=least_squares(lambda k:B(ker(un(k)))-t,k0,max_nfev=60)
        if best is None or q.cost<best[0]: best=(q.cost,un(q.x))
    print(n,round((2*best[0]/(t@t))**.5,3),np.round(best[1],3).tolist())

;; chart-ts WASM kernels: SIMD-accelerated hot math paths.
;; Layout convention: floats live in linear memory at byte offsets passed as i32.
;; Multi-value results are used for min/max pairs.

(module
  (memory (export "memory") 1)

  ;; ---------------------------------------------------------------------------
  ;; minmax_f32(ptr, len) -> (f32, f32)
  ;; 2x-unrolled SIMD min/max reduction over a contiguous f32 array.
  ;; NaN-free data assumed. Returns (nan, nan) for len = 0.
  ;; ---------------------------------------------------------------------------
  (func $minmax_f32 (export "minmax_f32") (param $ptr i32) (param $len i32) (result f32 f32)
    (local $p i32)
    (local $end i32)
    (local $end8 i32)
    (local $vmin0 v128)
    (local $vmax0 v128)
    (local $vmin1 v128)
    (local $vmax1 v128)
    (local $v0 v128)
    (local $v1 v128)
    (local $min f32)
    (local $max f32)
    (local $vf f32)
    (if (i32.eqz (local.get $len))
      (then (return (f32.const nan) (f32.const nan))))
    (local.set $p (local.get $ptr))
    (local.set $end (i32.add (local.get $ptr) (i32.shl (local.get $len) (i32.const 2))))
    (local.set $min (f32.load (local.get $p)))
    (local.set $max (local.get $min))
    (local.set $vmin0 (f32x4.splat (local.get $min)))
    (local.set $vmax0 (local.get $vmin0))
    (local.set $vmin1 (local.get $vmin0))
    (local.set $vmax1 (local.get $vmin0))
    ;; 2x unrolled SIMD body: 8 floats (32 bytes) per iteration
    (if (i32.ge_u (local.get $len) (i32.const 8))
      (then
        (local.set $end8 (i32.sub (local.get $end) (i32.const 32)))
        (block $v8done
          (loop $v8loop
            (br_if $v8done (i32.gt_u (local.get $p) (local.get $end8)))
            (local.set $v0 (v128.load (local.get $p)))
            (local.set $v1 (v128.load offset=16 (local.get $p)))
            (local.set $vmin0 (f32x4.min (local.get $vmin0) (local.get $v0)))
            (local.set $vmax0 (f32x4.max (local.get $vmax0) (local.get $v0)))
            (local.set $vmin1 (f32x4.min (local.get $vmin1) (local.get $v1)))
            (local.set $vmax1 (f32x4.max (local.get $vmax1) (local.get $v1)))
            (local.set $p (i32.add (local.get $p) (i32.const 32)))
            (br $v8loop)))
        (local.set $vmin0 (f32x4.min (local.get $vmin0) (local.get $vmin1)))
        (local.set $vmax0 (f32x4.max (local.get $vmax0) (local.get $vmax1)))))
    ;; single 4-float SIMD tail if at least 16 bytes remain
    (if (i32.le_u (i32.add (local.get $p) (i32.const 16)) (local.get $end))
      (then
        (local.set $v0 (v128.load (local.get $p)))
        (local.set $vmin0 (f32x4.min (local.get $vmin0) (local.get $v0)))
        (local.set $vmax0 (f32x4.max (local.get $vmax0) (local.get $v0)))
        (local.set $p (i32.add (local.get $p) (i32.const 16)))))
    ;; horizontal reduce of the 4 lanes
    (local.set $min
      (f32.min
        (f32.min (f32x4.extract_lane 0 (local.get $vmin0)) (f32x4.extract_lane 1 (local.get $vmin0)))
        (f32.min (f32x4.extract_lane 2 (local.get $vmin0)) (f32x4.extract_lane 3 (local.get $vmin0)))))
    (local.set $max
      (f32.max
        (f32.max (f32x4.extract_lane 0 (local.get $vmax0)) (f32x4.extract_lane 1 (local.get $vmax0)))
        (f32.max (f32x4.extract_lane 2 (local.get $vmax0)) (f32x4.extract_lane 3 (local.get $vmax0)))))
    ;; scalar tail
    (block $tdone
      (loop $tloop
        (br_if $tdone (i32.ge_u (local.get $p) (local.get $end)))
        (local.set $vf (f32.load (local.get $p)))
        (local.set $min (f32.min (local.get $min) (local.get $vf)))
        (local.set $max (f32.max (local.get $max) (local.get $vf)))
        (local.set $p (i32.add (local.get $p) (i32.const 4)))
        (br $tloop)))
    (return (local.get $min) (local.get $max)))

  ;; ---------------------------------------------------------------------------
  ;; minmax_f32_scalar(ptr, len) -> (f32, f32)
  ;; Scalar fallback export for engines without SIMD.
  ;; ---------------------------------------------------------------------------
  (func $minmax_f32_scalar (export "minmax_f32_scalar") (param $ptr i32) (param $len i32) (result f32 f32)
    (local $p i32)
    (local $end i32)
    (local $min f32)
    (local $max f32)
    (local $v f32)
    (if (i32.eqz (local.get $len))
      (then (return (f32.const nan) (f32.const nan))))
    (local.set $min (f32.load (local.get $ptr)))
    (local.set $max (local.get $min))
    (local.set $p (i32.add (local.get $ptr) (i32.const 4)))
    (local.set $end (i32.add (local.get $ptr) (i32.shl (local.get $len) (i32.const 2))))
    (block $done
      (loop $loop
        (br_if $done (i32.ge_u (local.get $p) (local.get $end)))
        (local.set $v (f32.load (local.get $p)))
        (local.set $min (f32.min (local.get $min) (local.get $v)))
        (local.set $max (f32.max (local.get $max) (local.get $v)))
        (local.set $p (i32.add (local.get $p) (i32.const 4)))
        (br $loop)))
    (return (local.get $min) (local.get $max)))

  ;; ---------------------------------------------------------------------------
  ;; sma_f32(src, dst, len, period)
  ;; Simple moving average. dst[i] = NaN for i < period - 1.
  ;; Sliding-window update in f64; round to f32 on store.
  ;; ---------------------------------------------------------------------------
  (func $sma_f32 (export "sma_f32") (param $src i32) (param $dst i32) (param $len i32) (param $period i32)
    (local $pSrc i32)
    (local $pOld i32)
    (local $pDst i32)
    (local $end i32)
    (local $pBytes i32)
    (local $fillCount i32)
    (local $sum f64)
    (local $pinv f64)
    (if (i32.eqz (local.get $period)) (then return))
    ;; NaN-fill dst[0 .. min(period-1, len))
    (local.set $fillCount (i32.sub (local.get $period) (i32.const 1)))
    (if (i32.gt_u (local.get $fillCount) (local.get $len))
      (then (local.set $fillCount (local.get $len))))
    (local.set $pDst (local.get $dst))
    (local.set $end (i32.add (local.get $dst) (i32.shl (local.get $fillCount) (i32.const 2))))
    (block $fdone
      (loop $floop
        (br_if $fdone (i32.ge_u (local.get $pDst) (local.get $end)))
        (f32.store (local.get $pDst) (f32.const nan))
        (local.set $pDst (i32.add (local.get $pDst) (i32.const 4)))
        (br $floop)))
    (if (i32.lt_u (local.get $len) (local.get $period)) (then return))
    (local.set $pinv (f64.div (f64.const 1) (f64.convert_i32_u (local.get $period))))
    (local.set $pBytes (i32.shl (local.get $period) (i32.const 2)))
    ;; seed: sum of src[0 .. period)
    (local.set $sum (f64.const 0))
    (local.set $pSrc (local.get $src))
    (local.set $end (i32.add (local.get $src) (local.get $pBytes)))
    (block $sdone
      (loop $sloop
        (br_if $sdone (i32.ge_u (local.get $pSrc) (local.get $end)))
        (local.set $sum (f64.add (local.get $sum) (f64.promote_f32 (f32.load (local.get $pSrc)))))
        (local.set $pSrc (i32.add (local.get $pSrc) (i32.const 4)))
        (br $sloop)))
    (f32.store (local.get $pDst) (f32.demote_f64 (f64.mul (local.get $sum) (local.get $pinv))))
    (local.set $pDst (i32.add (local.get $pDst) (i32.const 4)))
    ;; slide: pSrc starts at src + period*4, pOld starts at src
    (local.set $pOld (local.get $src))
    (local.set $end (i32.add (local.get $src) (i32.shl (local.get $len) (i32.const 2))))
    (block $mdone
      (loop $mloop
        (br_if $mdone (i32.ge_u (local.get $pSrc) (local.get $end)))
        (local.set $sum
          (f64.add (local.get $sum)
            (f64.sub
              (f64.promote_f32 (f32.load (local.get $pSrc)))
              (f64.promote_f32 (f32.load (local.get $pOld))))))
        (f32.store (local.get $pDst) (f32.demote_f64 (f64.mul (local.get $sum) (local.get $pinv))))
        (local.set $pSrc (i32.add (local.get $pSrc) (i32.const 4)))
        (local.set $pOld (i32.add (local.get $pOld) (i32.const 4)))
        (local.set $pDst (i32.add (local.get $pDst) (i32.const 4)))
        (br $mloop))))

  ;; ---------------------------------------------------------------------------
  ;; ema_f32(src, dst, len, period)
  ;; Exponential moving average, k = 2 / (period + 1), seeded with SMA(period).
  ;; ---------------------------------------------------------------------------
  (func $ema_f32 (export "ema_f32") (param $src i32) (param $dst i32) (param $len i32) (param $period i32)
    (local $pSrc i32)
    (local $pDst i32)
    (local $end i32)
    (local $fillCount i32)
    (local $sum f64)
    (local $k f64)
    (local $oneMinusK f64)
    (local $prev f64)
    (if (i32.eqz (local.get $period)) (then return))
    ;; NaN-fill dst[0 .. min(period-1, len))
    (local.set $fillCount (i32.sub (local.get $period) (i32.const 1)))
    (if (i32.gt_u (local.get $fillCount) (local.get $len))
      (then (local.set $fillCount (local.get $len))))
    (local.set $pDst (local.get $dst))
    (local.set $end (i32.add (local.get $dst) (i32.shl (local.get $fillCount) (i32.const 2))))
    (block $fdone
      (loop $floop
        (br_if $fdone (i32.ge_u (local.get $pDst) (local.get $end)))
        (f32.store (local.get $pDst) (f32.const nan))
        (local.set $pDst (i32.add (local.get $pDst) (i32.const 4)))
        (br $floop)))
    (if (i32.lt_u (local.get $len) (local.get $period)) (then return))
    (local.set $k
      (f64.div (f64.const 2) (f64.convert_i32_u (i32.add (local.get $period) (i32.const 1)))))
    (local.set $oneMinusK (f64.sub (f64.const 1) (local.get $k)))
    ;; seed: SMA of src[0 .. period)
    (local.set $sum (f64.const 0))
    (local.set $pSrc (local.get $src))
    (local.set $end (i32.add (local.get $src) (i32.shl (local.get $period) (i32.const 2))))
    (block $sdone
      (loop $sloop
        (br_if $sdone (i32.ge_u (local.get $pSrc) (local.get $end)))
        (local.set $sum (f64.add (local.get $sum) (f64.promote_f32 (f32.load (local.get $pSrc)))))
        (local.set $pSrc (i32.add (local.get $pSrc) (i32.const 4)))
        (br $sloop)))
    (local.set $prev (f64.div (local.get $sum) (f64.convert_i32_u (local.get $period))))
    (f32.store (local.get $pDst) (f32.demote_f64 (local.get $prev)))
    (local.set $pDst (i32.add (local.get $pDst) (i32.const 4)))
    ;; ema[i] = src[i] * k + prev * (1 - k)
    (local.set $end (i32.add (local.get $src) (i32.shl (local.get $len) (i32.const 2))))
    (block $mdone
      (loop $mloop
        (br_if $mdone (i32.ge_u (local.get $pSrc) (local.get $end)))
        (local.set $prev
          (f64.add
            (f64.mul (f64.promote_f32 (f32.load (local.get $pSrc))) (local.get $k))
            (f64.mul (local.get $prev) (local.get $oneMinusK))))
        (f32.store (local.get $pDst) (f32.demote_f64 (local.get $prev)))
        (local.set $pSrc (i32.add (local.get $pSrc) (i32.const 4)))
        (local.set $pDst (i32.add (local.get $pDst) (i32.const 4)))
        (br $mloop))))

  ;; ---------------------------------------------------------------------------
  ;; rolling_max_f32(src, dst, tmp, len, period)
  ;; Sliding-window maximum over `period` values (van Herk/Gil-Werman).
  ;; ---------------------------------------------------------------------------
  (func $rolling_max_f32 (export "rolling_max_f32")
    (param $src i32) (param $dst i32) (param $tmp i32) (param $len i32) (param $period i32)
    (local $i i32)
    (local $k i32)
    (local $acc f32)
    (local $v f32)
    (if (i32.eqz (local.get $period)) (then return))
    (local.set $i (i32.const 0))
    (local.set $k (i32.const 0))
    (block $fdone
      (loop $floop
        (br_if $fdone (i32.ge_u (local.get $i) (local.get $len)))
        (local.set $v (f32.load (i32.add (local.get $src) (i32.shl (local.get $i) (i32.const 2)))))
        (local.set $acc
          (select (local.get $v) (f32.max (local.get $acc) (local.get $v)) (i32.eqz (local.get $k))))
        (f32.store (i32.add (local.get $dst) (i32.shl (local.get $i) (i32.const 2))) (local.get $acc))
        (local.set $k (i32.add (local.get $k) (i32.const 1)))
        (if (i32.eq (local.get $k) (local.get $period)) (then (local.set $k (i32.const 0))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $floop)))
    (local.set $i (local.get $len))
    (local.set $k (i32.rem_u (local.get $len) (local.get $period)))
    (block $bdone
      (loop $bloop
        (br_if $bdone (i32.eqz (local.get $i)))
        (local.set $i (i32.sub (local.get $i) (i32.const 1)))
        (local.set $v (f32.load (i32.add (local.get $src) (i32.shl (local.get $i) (i32.const 2)))))
        (if (i32.eqz (local.get $k)) (then (local.set $k (local.get $period))))
        (local.set $acc
          (select (local.get $v) (f32.max (local.get $acc) (local.get $v))
            (i32.or (i32.eq (local.get $k) (local.get $period)) (i32.eq (local.get $i) (i32.sub (local.get $len) (i32.const 1))))))
        (f32.store (i32.add (local.get $tmp) (i32.shl (local.get $i) (i32.const 2))) (local.get $acc))
        (local.set $k (i32.sub (local.get $k) (i32.const 1)))
        (br $bloop)))
    (local.set $i (i32.sub (local.get $period) (i32.const 1)))
    (block $vdone
      (loop $vloop
        (br_if $vdone (i32.gt_u (i32.add (local.get $i) (i32.const 4)) (local.get $len)))
        (v128.store (i32.add (local.get $dst) (i32.shl (local.get $i) (i32.const 2)))
          (f32x4.max
            (v128.load (i32.add (local.get $tmp)
              (i32.shl (i32.add (i32.sub (local.get $i) (local.get $period)) (i32.const 1)) (i32.const 2))))
            (v128.load (i32.add (local.get $dst) (i32.shl (local.get $i) (i32.const 2))))))
        (local.set $i (i32.add (local.get $i) (i32.const 4)))
        (br $vloop)))
    (block $tdone
      (loop $tloop
        (br_if $tdone (i32.ge_u (local.get $i) (local.get $len)))
        (f32.store (i32.add (local.get $dst) (i32.shl (local.get $i) (i32.const 2)))
          (f32.max
            (f32.load (i32.add (local.get $tmp)
              (i32.shl (i32.add (i32.sub (local.get $i) (local.get $period)) (i32.const 1)) (i32.const 2))))
            (f32.load (i32.add (local.get $dst) (i32.shl (local.get $i) (i32.const 2))))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $tloop)))
    (local.set $i (i32.const 0))
    (block $ndone
      (loop $nloop
        (br_if $ndone (i32.ge_u (local.get $i) (i32.sub (local.get $period) (i32.const 1))))
        (br_if $ndone (i32.ge_u (local.get $i) (local.get $len)))
        (f32.store (i32.add (local.get $dst) (i32.shl (local.get $i) (i32.const 2))) (f32.const nan))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $nloop))))

  ;; ---------------------------------------------------------------------------
  ;; rolling_min_f32(src, dst, tmp, len, period)
  ;; Sliding-window minimum over `period` values (van Herk/Gil-Werman).
  ;; ---------------------------------------------------------------------------
  (func $rolling_min_f32 (export "rolling_min_f32")
    (param $src i32) (param $dst i32) (param $tmp i32) (param $len i32) (param $period i32)
    (local $i i32)
    (local $k i32)
    (local $acc f32)
    (local $v f32)
    (if (i32.eqz (local.get $period)) (then return))
    (local.set $i (i32.const 0))
    (local.set $k (i32.const 0))
    (block $fdone
      (loop $floop
        (br_if $fdone (i32.ge_u (local.get $i) (local.get $len)))
        (local.set $v (f32.load (i32.add (local.get $src) (i32.shl (local.get $i) (i32.const 2)))))
        (local.set $acc
          (select (local.get $v) (f32.min (local.get $acc) (local.get $v)) (i32.eqz (local.get $k))))
        (f32.store (i32.add (local.get $dst) (i32.shl (local.get $i) (i32.const 2))) (local.get $acc))
        (local.set $k (i32.add (local.get $k) (i32.const 1)))
        (if (i32.eq (local.get $k) (local.get $period)) (then (local.set $k (i32.const 0))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $floop)))
    (local.set $i (local.get $len))
    (local.set $k (i32.rem_u (local.get $len) (local.get $period)))
    (block $bdone
      (loop $bloop
        (br_if $bdone (i32.eqz (local.get $i)))
        (local.set $i (i32.sub (local.get $i) (i32.const 1)))
        (local.set $v (f32.load (i32.add (local.get $src) (i32.shl (local.get $i) (i32.const 2)))))
        (if (i32.eqz (local.get $k)) (then (local.set $k (local.get $period))))
        (local.set $acc
          (select (local.get $v) (f32.min (local.get $acc) (local.get $v))
            (i32.or (i32.eq (local.get $k) (local.get $period)) (i32.eq (local.get $i) (i32.sub (local.get $len) (i32.const 1))))))
        (f32.store (i32.add (local.get $tmp) (i32.shl (local.get $i) (i32.const 2))) (local.get $acc))
        (local.set $k (i32.sub (local.get $k) (i32.const 1)))
        (br $bloop)))
    (local.set $i (i32.sub (local.get $period) (i32.const 1)))
    (block $vdone
      (loop $vloop
        (br_if $vdone (i32.gt_u (i32.add (local.get $i) (i32.const 4)) (local.get $len)))
        (v128.store (i32.add (local.get $dst) (i32.shl (local.get $i) (i32.const 2)))
          (f32x4.min
            (v128.load (i32.add (local.get $tmp)
              (i32.shl (i32.add (i32.sub (local.get $i) (local.get $period)) (i32.const 1)) (i32.const 2))))
            (v128.load (i32.add (local.get $dst) (i32.shl (local.get $i) (i32.const 2))))))
        (local.set $i (i32.add (local.get $i) (i32.const 4)))
        (br $vloop)))
    (block $tdone
      (loop $tloop
        (br_if $tdone (i32.ge_u (local.get $i) (local.get $len)))
        (f32.store (i32.add (local.get $dst) (i32.shl (local.get $i) (i32.const 2)))
          (f32.min
            (f32.load (i32.add (local.get $tmp)
              (i32.shl (i32.add (i32.sub (local.get $i) (local.get $period)) (i32.const 1)) (i32.const 2))))
            (f32.load (i32.add (local.get $dst) (i32.shl (local.get $i) (i32.const 2))))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $tloop)))
    (local.set $i (i32.const 0))
    (block $ndone
      (loop $nloop
        (br_if $ndone (i32.ge_u (local.get $i) (i32.sub (local.get $period) (i32.const 1))))
        (br_if $ndone (i32.ge_u (local.get $i) (local.get $len)))
        (f32.store (i32.add (local.get $dst) (i32.shl (local.get $i) (i32.const 2))) (f32.const nan))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $nloop))))
)
